# Evaluation material and new intents: decisions

Area owner: evaluator work (`src/evalpool.ts`, `scripts/evalpool-*.ts`, `scripts/propose-intent.ts`, `scripts/get-machina.ts`, `test/evalpool.test.ts`, `evalpool/`, `intents/`). Everything here was run against the live beta node `http://13.237.89.59:7148` (chain 11155111) from 2026-11-11 20:00 UTC; uploads at 2026-11-12 00:14 to 00:39 UTC; the post-freeze check and the final simulations at epoch 2070/2071 (about 05:20 UTC by the machine clock). Contributor address: `0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd` (from `wallet-address.txt`; the key is read only through `src/config.ts` and is never printed or logged).

## 1. What was uploaded

All uploads were signed with the wallet (EIP-191, exactly the docs' five-line message) and accepted on the first try. No row was rejected, duplicated or flagged as a near-duplicate by the node. The full log is `evalpool/uploads.log.jsonl`.

| Intent | File | Sent | Accepted | Duplicate | Rejected | Our rows after upload | Pool before | Pool after upload |
|---|---|---|---|---|---|---|---|---|
| `WEATHER_CHECK_TEMPERATURE` | `pairs/WEATHER_CHECK_TEMPERATURE.truth-...open-meteo.jsonl` (1 truth source) | 1 | 1 | 0 | 0 | admitted 1 | eligible 6, 5 submitters | eligible 6 + admitted 1, 6 submitters |
| `AIR_QUALITY_INDEX_GENERAL` | `pairs/AIR_QUALITY_INDEX_GENERAL.truth-...open-meteo-aq.jsonl` (1 truth source) | 1 | 1 | 0 | 0 | admitted 1 | eligible 305, 2 submitters | eligible 305 + admitted 1, 3 submitters |
| `WEATHER_FORECAST_GENERAL` | `pairs/WEATHER_FORECAST_GENERAL.jsonl` | 60 | 60 | 0 | 0 | admitted 60, all `attested` | eligible 75, 1 submitter | eligible 75 + admitted 60, 2 submitters |
| `STORM_ALERT_GENERAL` | `pairs/STORM_ALERT_GENERAL.jsonl` | 60 | 60 | 0 | 0 | admitted 60, all `attested` | eligible 66, 1 submitter | eligible 66 + admitted 60, 2 submitters |
| `SATELLITE_IMAGERY_ANALYSIS_GENERAL` | `pairs/SATELLITE_IMAGERY_ANALYSIS_GENERAL.jsonl` | 33 | 33 | 0 | 0 | admitted 33, all `attested` | eligible 197, 1 submitter | eligible 197 + admitted 33, 2 submitters |
| `IMAGE_CAPTIONING_GENERAL` | `pairs/IMAGE_CAPTIONING_GENERAL.jsonl` | 44 | 44 | 0 | 0 | admitted 44, all `attested` | empty, 0 submitters | admitted 44, 1 submitter |

### State after the epoch freeze (checked with `scripts/evalpool-status.ts --all` and `myRows()`, epoch 2070/2071)

The pool froze at the next rollover (snapshot activation epoch 2070) and every row we sent is now in the **active snapshot**. All 199 of our rows are `eligible`; none was rejected, superseded or held, and none carries a `reason_code` (so no near-duplicate, `duplicate_case`, `source_unparseable` or `rate_limited` outcome anywhere). The two truth sources are `eligible` too, so the node can call them from epoch 2070 on.

| Intent | Our rows now | Provenance class | Pool now (active snapshot) | Contributors (eligible / needed) |
|---|---|---|---|---|
| `WEATHER_CHECK_TEMPERATURE` | 1 truth source, eligible | unverified (no provenance block on a truth source) | 7 eligible (was 6) | 6 / 5, so usable |
| `AIR_QUALITY_INDEX_GENERAL` | 1 truth source, eligible | unverified | 306 eligible (was 305) | 3 / 5 |
| `WEATHER_FORECAST_GENERAL` | 60 eligible | attested 60 | 135 eligible (was 75) | 2 / 5 |
| `STORM_ALERT_GENERAL` | 60 eligible | attested 60 | 126 eligible (was 66) | 2 / 5 |
| `SATELLITE_IMAGERY_ANALYSIS_GENERAL` | 33 eligible | attested 33 | 230 eligible (was 197) | 2 / 5 |
| `IMAGE_CAPTIONING_GENERAL` | 44 eligible | attested 44 | 44 eligible (was empty) | 1 / 5 |

Our share of each pool: 44 percent of the forecast pool (60 of 135), 48 percent of the storm pool (60 of 126), 14 percent of the satellite pool, 100 percent of the caption pool (44 of 44). The per-contributor cap (at most half of a pool, applied once a pool has 200 rows) is not in force for any of these yet; it would start to hold new rows of ours, not the existing ones, if a pool passed 200 rows without other contributors. For this reason no further rows were sent.

What the states mean here: a row is `admitted` once it passed the node's checks and `eligible` once it is in a frozen snapshot. The pool is frozen once per epoch (3 hours on this node), so rows sent during an epoch are frozen at the next rollover and active from then (ours: snapshot activation epoch 2070). A pool is only used for ranking once it holds material from 5 different contributors; **none of the judgment pools is at 5 yet** (they are at 2, 2, 2 and 1 contributors), so these uploads are a contribution towards that threshold, not a finished ranking. `WEATHER_CHECK_TEMPERATURE` already has 5 eligible contributors, so a new truth source there is used from the next freeze.

Row counts, windows and classes: the forecast and storm files use 12 rows for each of the windows 24/48/72/120/168 h and 60 distinct places on all inhabited continents; the satellite file has 33 places (one of 34 was dropped: the "Nile Delta near Tanta" pixel window never exceeds NDVI 0.25, which means built-up or water pixels, so the farmland label would have misled); the caption file has 44 images from 21 Commons categories (at most 4 per category).

### Not uploaded, and why

| Target | Decision |
|---|---|
| `LIVE_PORT_CONGESTION_GENERAL` | Skipped. Its answer fields are vessels at anchor, wait hours and a congestion level. The only key-less port data found, IMF PortWatch's daily ports table (ArcGIS REST, no key), holds port calls and import/export volume estimates, not queues or waiting time. Turning port calls into a "congestion level" would be inventing the answer. |
| `SHIP_RATE_ETA_GENERAL` | Skipped. Carrier quotes need accounts or keys; no key-less source exists. Its pool also already holds 199 eligible rows from one contributor plus 262 rows held at the per-day limit and 103 refused as near-duplicates, so more rows of ours would add little. |
| `WAREHOUSE_INVENTORY_GENERAL` | Skipped. Bin and pallet counts are private operational data; no public source. Nothing was fabricated. |
| `CURRENCY_EXCHANGE_CONVERT` second FX source | Skipped. The pool already has 5 contributors and 67 eligible rows (one source was refused as unparseable, which is a hint to check sources before sending, as done here). No need seen. |
| `AIR_QUALITY_INDEX_GENERAL` question pairs | Not built. See the mismatch note in section 5: the intent has no published question form, and only truth-source material was asked for. It is the obvious next use of the weather generator. |

## 2. The uploader (`src/evalpool.ts`, `scripts/evalpool-upload.ts`, `scripts/evalpool-status.ts`)

- Signing is the docs' message verbatim: five lines joined by `\n`, no trailing newline, `body_sha256` of the file's exact bytes, a fresh 32-character hex nonce, the node's chain id 11155111; `signMessage` from viem; headers `X-Evalpool-Signature` and `X-Evalpool-Nonce`; `Content-Type: application/x-ndjson`; the request body is the same `Buffer` that was hashed (no re-encoding). The node accepted a checksummed `submitter`.
- `validateRows` mirrors the documented limits: prompt 16 to 16,000 characters, chosen and rejected 8 to 32,000 (counted after NFC and whitespace collapsing), chosen and rejected must differ, a row at most 64 KiB, one prompt once, NUL and control characters, `intent_id` match, label kinds, and the truth-source row shape (no prompt/chosen/rejected, `source` required, `source` refused on other rows).
- Near-duplicates: the node's similarity measure is not published, so `promptSimilarity` is a deliberately strict proxy (the largest of edit similarity, a difflib-style sequence ratio, word-set overlap and word-count cosine). The generators keep every pair below about 0.76. The node's real verdict (`reason_code: near_duplicate`) never appeared.
- Truth sources are checked against the closed miner schema of `telegraph-docs/miners/yaml-config.md` (allowed keys at root, endpoint, auth, semantics, signal mapping; https public host; `auth.type: none`; an endpoint listing the intent; 32 KB and 32 endpoints). The repo has no YAML library and no dependency may be added, so `parseYamlSubset` reads the subset these files use (block and flow collections, quoted and plain scalars, folded scalars, comments). It was checked against `js-yaml` 4.1.0 (installed outside the repo, in the scratchpad) on both truth-source files: identical results. A YAML that uses unsupported syntax produces a warning, never a false error.
- `scripts/evalpool-upload.ts <INTENT> <file> [--dry-run] [--force]` prints validation, the response verbatim, and appends time, intent, file, sha256, response counts and the pool state before to `evalpool/uploads.log.jsonl`. It refuses to send a file with local errors unless `--force`. `scripts/evalpool-status.ts` shows pool and own-row states, reason codes and provenance classes. `scripts/evalpool-build-truth-source.ts` is the `jq -Rsc` equivalent.
- Tests (`test/evalpool.test.ts`, 30, no network or wallet): the message string and the signature recovery with a throwaway key, nonce limits, every validation rule, the YAML subset parser, truth-source failure codes, the upload request (headers, body bytes, hash), dry run, paging of `myRows`, and the pure parts of the three generators (window statistics, storm rule, wrong-answer rules, prompt spreading, NDVI scaling and classes, Commons description filters).

## 3. Truth sources

Files: `evalpool/truth-sources/WEATHER_CHECK_TEMPERATURE.open-meteo.yaml`, `evalpool/truth-sources/AIR_QUALITY_INDEX_GENERAL.open-meteo-aq.yaml`. Both follow the docs' example (version, kind, id 0, slug, protocol, base_url, `auth: none`, one endpoint with `external_path` carrying the fixed query, `params.query.required`, `semantics.supported_intents`).

- **How the request is built.** The docs say the node's request builder fills the declared params from the question; there is no geocoding step and no way to split "lat,lon" in YAML. `WEATHER_CHECK_TEMPERATURE` is asked as "What is the current air temperature in {key}, in degrees Celsius?" with keys London, Karachi and Tokyo (read from the on-chain spec, `getIntentSpec`). So the Open-Meteo source declares `latitude` and `longitude` params whose descriptions tell the builder to use the city centre to 4 decimals, with those three cities as worked examples, and says to take the numbers from "lat,lon" when that is what is given. Existing miners on the node (`aq-om-hourly`, `dc-om`) do the same with plain `latitude`/`longitude` params. This is the one place where a truth source depends on the builder getting coordinates right: moving 0.2 degrees changed the reading by 1.0, 2.5 and 0.2 C (London, Karachi, Tokyo), hence the 4-decimal centres in the description.
- **Open-Meteo was expressible**, so the fall-back `wttr.in` was not used; it was also unreachable from here (empty replies).
- **Verified by hand** (2026-11-12 00:00 UTC, the exact URL shape the YAML describes): London 8.8, Karachi 22.2, Tokyo 10.4 C from `api.open-meteo.com/v1/forecast?current=temperature_2m`. Cross-check against airport METARs from `aviationweather.gov` at the same hour: Heathrow 7, Karachi 23, Haneda 13 C. They differ by 0.8 to 2.6 C because Open-Meteo is a model value for a grid cell and the METAR is one airport, so the comparator's tolerance matters; the source is honest about being a model value. Air quality at the same hour: London US AQI 64, Karachi 74, Tokyo 100.
- **No `intent_mapping`.** The docs' truth-source example has none, the node reads the answer with its parser and the intent's format, and an invalid mapping would cost the whole source. The temperature field is literally `current.temperature_2m`.
- **Outcome**: both accepted (`admitted`, no `reason_code`). If a source had been refused the plan was to read the reason, fix and retry up to 3 times with a fresh nonce; that was not needed.
- **`AIR_QUALITY_INDEX_GENERAL` caveat.** `GET /engine/v1/intents/AIR_QUALITY_INDEX_GENERAL` says `class: deterministic`, but the Diamond lists the prefix `AIR_QUALITY_INDEX` as kind 3 (judgment) and `GET /api/wasm?resolve=AIR_QUALITY_INDEX_GENERAL` says `scorer: judgment`, `served_by: GENERIC`, `generic_fallback: true`. A judgment scorer ranks on question pairs, not truth sources, so this truth source is probably never used. It was uploaded because it was asked for and is harmless. The 305 existing rows are question pairs. A question-pair set built from the same Open-Meteo air-quality API would be the material that counts for that intent.
- Licence: Open-Meteo data is CC BY 4.0, the API is free for non-commercial use without a key. A truth source is only a description of the API; nothing is copied.

## 4. Question pairs: how each generator works

The honesty rule: nothing in any row was written by a language model, and nothing was presented as human material unless a human wrote it. Rows are built by scripts from real API data or real human text. Every generator is seeded, so the same API answers produce the same file, and each writes a `.meta.json` with the build time and settings. The node classed every row as `attested`, which only means "has an http(s) source_url": it is not a claim that the node verified the content. The chosen side is real data put through a template; the rejected side is deliberately wrong and says so in the generator's header and here. `source_kind` is `public_api` for the weather and satellite rows and `human` for the captions; no row uses `llm`, `synthetic`, `generated` or `model`.

### `WEATHER_FORECAST_GENERAL` and `STORM_ALERT_GENERAL` (`scripts/evalpool-build-weather.ts`)

- **Source**: Open-Meteo forecast API, key-less, CC BY 4.0 data. One call per row for the stated window (`forecast_hours` 24/48/72/120/168, hourly temperature, precipitation, precipitation probability, wind, gusts, weather code), starting at the current UTC hour. The row's `provenance.source_url` is that exact URL.
- **Places**: a fixed list of 60 farming regions in 38 countries and 10 climate classes (the list is in the script, with city, country, coordinates, climate and a crop for prompt context).
- **Chosen** is a template in the intent's own field vocabulary (forecast: `temp_max_c`, `temp_min_c`, `precipitation_probability_pct`, `condition`, plus totals; storm: `risk_level`, `risk_score`, `peak_gust_kmh`, `precipitation_mm`, `window`). Condition words come from the most frequent WMO code; the storm `risk_score` and `risk_level` are **our rule, not an official warning**: score = max of gust, rain, hourly rain and thunderstorm components (stated in the script header), level LOW/MODERATE/HIGH/SEVERE at 0.25/0.5/0.75.
- **Rejected** alternates by a seeded draw: (A) the real forecast of a different-climate place for the same window, claimed for the asked place, kept only if it is 7 to 22 C away in maximum temperature or flips wet/dry (storm: 0.3 or more apart in risk); (B) the real values shifted: temperatures by 8 to 15 C in the direction that stays believable for the place (never above 44 or below -35 C), a dry window turned into 25 to 60 mm of rain, a wet one made dry, a calm storm window made HIGH, a stormy one made LOW. First drafts showed a tropical city at -6.8 C and a desert city with 133 mm and SEVERE risk; both rules were tightened and the files rebuilt before upload.
- **Prompts**: 28 forecast and 24 storm phrasings, optional farm context (crop), optional prefix and suffix, chosen greedily so every new prompt stays under 0.74 similarity to the earlier ones. A first version with plain templates reached 85 to 87 percent under difflib and cosine measures, which is why the proxy was strengthened and wrappers added.
- **Ageing**: forecasts are correct as of the build time (forecast and storm files `2026-11-12T00:34Z`, satellite `00:35Z`, captions `00:38Z`; each `.meta.json` has the exact time). A forecast row is a question with a known-good answer at that moment, not a statement about next week's weather. The ranking half asks miners the question later, when the stated window and the real weather have moved on, so these rows are best read as test questions of the form "can you do the lookup and the arithmetic", not as a scoring truth. Anyone using the evaluation should know this; there is no way to attach an expiry to a row.

### `SATELLITE_IMAGERY_ANALYSIS_GENERAL` (`scripts/evalpool-build-satellite.ts`)

- **Source**: ORNL DAAC MODIS web service (key-less JSON), product MOD13Q1 250 m 16-day NDVI, scale 0.0001, latest four composites (2026-08-29, 09-14, 09-30, 10-16), a 9 x 9 pixel window (about 2.25 km) around a farmland point in 34 named agricultural areas. NASA land-product data are open; the ORNL DAAC citation is in the script header. One request per place; its URL is the provenance. Mean NDVI uses valid pixels only (fill value -3000 excluded).
- **Rows**: one question per place, rotating level / change since the previous composite / trend over four composites. Chosen = template filled with the real means, dates and a class and direction from stated rules (NDVI class thresholds 0.10/0.25/0.45/0.65/0.85; change of 0.03, or 0.05 net over four). Rejected = another place's real series for the same dates, or our series shifted by 0.30 to 0.45 and reversed in time, kept inside NDVI 0.08 to 0.85 and at least 0.2 from the truth.
- **Limits**: MODIS is coarse and 16-day, so these are regional vigour questions, not field-scale ones; the "latest composite" moves forward every 16 days and rows state their dates.

### `IMAGE_CAPTIONING_GENERAL` (`scripts/evalpool-build-captions.ts`)

- **Source**: Wikimedia Commons API (key-less) over 21 crop-disease and crop-pest categories. Descriptions are text written by Commons contributors, available under CC BY-SA 4.0 (some files are public domain or CC0); each row's `provenance.source_url` is the file page, and `.meta.json` lists licence and author per file. The images are not copied; the prompt links to the file.
- **Chosen** is the file's own description, with HTML removed. A description is kept only if it is 30 to 220 characters, has 6 or more words, reads as English prose about a plant, pest or crop (no filenames, credit lines, book plates, figure legends, micrographs, molecular diagrams, first-person chatter, lab cultures, other languages), and is not just the file name again. **Rejected** is a human description of a different image from another category, sharing no disease, pest or crop term with the chosen one, and each wrong caption is used once. An earlier build, checked by eye, had title-only captions, credit lines and a wrong caption that was also powdery mildew; the filters were tightened and the file rebuilt before upload.
- **Prompts**: "Describe what this image shows: <URL>" in 20 phrasings with optional wrappers. The URL dominates each prompt, so the proxy similarity is higher here (79 percent at most).
- **Caveat**: the file descriptions are as good as Commons contributors made them, some are terse ("Damage caused by thrips in orange."). Several describe an insect or a drought, not a disease. A few chosen captions are in the Commons style ("X on Y, place"), not a model-style alt-text.

## 5. Where the docs and the node disagreed

- `devnode.telegraphprotocol.com` does not resolve from here; the node at `13.237.89.59:7148` works and everything above used it. Epochs are 3 hours, not 1.
- `GET /api/wasm?resolve=<INTENT>` returns the resolution object **plus the whole list of 335 scoring modules**, not just one entry.
- `GET /engine/v1/intents/<I>` `class` is not the chain's kind. `AIR_QUALITY_INDEX_GENERAL`: class `deterministic`, Diamond kind 3, scorer `judgment`. `SHIP_RATE_ETA_GENERAL`, `LIVE_PORT_CONGESTION_GENERAL`, `WAREHOUSE_INVENTORY_GENERAL`: the bounties catalogue says hybrid or deterministic, the node and the Diamond say judgment. Do not use `class` for decisions; use `getPrefixes()` or `/api/wasm?resolve`.
- `intentProposalParams()` returns `(1000000, 0)`. The second value is 0, so the MACHINA amount of the bond is not reported there; the contract takes it at the pool price when called (a simulated call reverts with `ERC20InsufficientAllowance(Diamond, 0, 143890064738596600)`, which is 0.1439 MACHINA, and that equals the pool-price figure within 0.002 percent).
- The docs say 2 USDC buys about 2 MACHINA and an adapter bond is about 5.3 MACHINA. At the pool today 1 USDC buys 0.144 MACHINA (about $6.95 per MACHINA, pool tick 256936), a $1 bond is 0.144 MACHINA (0.1439 at the first check, 0.1434 at the last: the price drifts) and a $5 bond 0.72 MACHINA. Six USDC is plenty for five proposals; a quote through SwapRouter02 gave 6.25 USDC to 0.8936 MACHINA (0.8907 at the last check).
- `getIntentSpec(string)` exists on the Diamond (selector 0x5709bf84, returns the nine-field tuple) but is not named in the docs. It was the way to read each deterministic intent's questions. `getIntentProposal(string)` returns `(address proposer, uint256, string description, spec)`: that layout is deduced from the zero-state answer and the selector table, not documented; it has not been checked against a non-empty proposal.
- Everything else in the contribute-evaluation-data page matched: the signing, the error-free upload, the `admitted` state, `state_counts`, provenance classes, the `mine` and `status` endpoints. The node accepted a mixed-case address.

## 6. New intents proposed

Rule used: reusable primitives for anyone, named `<EXISTING_PREFIX>_<SUFFIX>`, taking their prefix's kind. Read from the Diamond: 134 prefixes; kind 1 is `WEATHER_CHECK`, `STOCK_PRICE`, `CRYPTO_PRICE`, `CURRENCY_EXCHANGE`, `SSL_VERIFICATION`, `FX_NOW`; kind 2 is `URL_SCAN`, `CVE_LOOKUP`, `MALWARE_DETECTION`, `THREAT_INTELLIGENCE`; everything else is kind 3 (judgment). None of the five names exists as an intent or as a pending proposal.

| Intent | Kind | Why it is a reusable primitive | Status |
|---|---|---|---|
| `WEATHER_CHECK_SOIL_MOISTURE` | deterministic | Seed-zone (3 to 9 cm) soil moisture of a city, for irrigation, insurance, wildfire fuel, earthworks. Truth source (Open-Meteo `soil_moisture_3_to_9cm`) written and checked by hand: Des Moines 0.223, Nairobi 0.193, Ludhiana 0.091 m3/m3. | simulated OK, **blocked on gas** |
| `WEATHER_CHECK_SOIL_TEMPERATURE` | deterministic | Soil temperature at 6 cm, the sowing trigger for crops and the frost-depth input for engineers. Truth source (Open-Meteo `soil_temperature_6cm`) checked by hand: 12.0, 18.0, 21.1 C. | simulated OK, **blocked on gas** |
| `WEATHER_FORECAST_GROWING_DEGREE_DAYS` | judgment | The organisers' own list of capabilities without an intent. GDD is the standard crop-stage and pest-timing quantity. Under `WEATHER_FORECAST` because no key-less API returns a GDD total, so a deterministic truth source cannot exist. | simulated OK, **blocked on gas** |
| `SATELLITE_IMAGERY_ANALYSIS_CROP_HEALTH` | judgment | Crop vigour from NDVI/EVI, the commonest agricultural use of the family, with checkable values and dates. The pair generator for it already exists. | simulated OK, **blocked on gas** |
| `FINANCIAL_DATA_COMMODITY_SPOT` | judgment | Spot or front-month price of a physical commodity with its unit; no existing intent answers "what does a bushel of wheat cost". | simulated OK, **blocked on gas** |

Files: `intents/<NAME>.md` (purpose, users, params, fields, kind, spec, example, scoring, truth-source or pair plan) and `intents/<NAME>.json` (the exact `proposeIntent` arguments) for each of the five; `intents/truth-sources/WEATHER_CHECK_SOIL_MOISTURE.open-meteo.yaml` and `intents/truth-sources/WEATHER_CHECK_SOIL_TEMPERATURE.open-meteo.yaml` for the two deterministic ones.

Considered and left out (five is the cap, each costs a bond): `WEATHER_CHECK_PRECIPITATION` (the comparator never receives a truth of 0 and a 24 hour total is often exactly 0, so many questions would have no reference); `WEATHER_CHECK_GROWING_DEGREE_DAYS` (a derived total, no key-less API returns it); a `WEATHER_FORECAST_SEASONAL_OUTLOOK`, `IMAGE_CAPTIONING_PLANT_DISEASE` and `NEWS_SEARCH_PEST_OUTBREAK` (reasonable, but narrower than the five above, and there is no truth source or pair generator for them yet); `RESEARCH_QUERY_SOIL_PROFILE` (the `RESEARCH_QUERY` family is literature question answering, a poor fit for a data lookup).

Deterministic spec design, modelled on the live `WEATHER_CHECK_TEMPERATURE` (comparator 1, tolerance 20, scale 10, keys London, Karachi, Tokyo): the comparator code 1 error is the absolute difference in scaled integer units, and the score falls linearly to 0 at twice the tolerance. Soil moisture: tolerance 40 at scale 1000 (0.040 m3/m3), soil temperature: tolerance 30 at scale 10 (3.0 C), both with the keys Des Moines, Nairobi and Ludhiana, chosen as three farming regions on three continents. `fusion` is empty and `truthParams` is `{}` as for the temperature intent. Each description is in the house style (what it asks; an example mapped to the intent; "Not:" pointers to the neighbouring intents, all of which exist on the node).

**Simulation** (run twice, about 4 hours apart, same result both times). `scripts/propose-intent.ts <NAME>` checks the proposal against the documented rules and the on-chain catalog, then runs `eth_call` from our address twice. The first call, against the real state, stops at the bond with `ERC20InsufficientAllowance(Diamond, 0, 0.1439 MACHINA)`: the name, prefix, spec and description checks all passed before reaching it. The second grants our address MACHINA and allowance with a state override (storage slots found by probing; the RPC supports overrides) and **passes in full for all five** (`simulateContract` returns without revert). As a control, the same override run against deliberately bad proposals reproduced every documented revert: `IntentCatalog: intent exists`, `name is a prefix`, `no registered prefix`, `zero scale`, `zero tolerance`, `no question keys`, `bad comparator`, `fusion is for hybrid intents`, `a judgment intent takes no spec`, and `MinerRegistryFacet: empty description`, so a pass is meaningful.

**Blocked on gas.** The wallet holds 0 Sepolia ETH (checked at the start, again after the uploads, and in the last run of the simulations), so nothing could be sent: no mint, no swap, no approve, no `proposeIntent`. `--send` stops with a clear message. Gas needs: `proposeIntent` is expensive because the description and spec strings are stored: 5.49M gas (soil moisture), 4.80M (soil temperature) and 2.7M to 2.8M each for the judgment ones. The base fee is about 71 wei so the base cost is nothing, but a 1 gwei tip would make it about 0.005 ETH for the largest, so fund the wallet with **0.05 ETH** to cover the five proposals, the mint, the approvals and the swap with margin.

Commands to run once the wallet has Sepolia ETH (address `0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd`):

```
cd apps/cropcycle
npx tsx scripts/get-machina.ts --bonds 5            # quote only: 6.25 USDC -> about 0.89 MACHINA
npx tsx scripts/get-machina.ts --bonds 5 --send     # mint test USDC, approve SwapRouter02, swap (5% slippage guard)
for n in WEATHER_CHECK_SOIL_MOISTURE WEATHER_CHECK_SOIL_TEMPERATURE WEATHER_FORECAST_GROWING_DEGREE_DAYS \
         SATELLITE_IMAGERY_ANALYSIS_CROP_HEALTH FINANCIAL_DATA_COMMODITY_SPOT; do
  npx tsx scripts/propose-intent.ts $n --send       # approve (once, 3x the bond), proposeIntent, read back getIntentProposal
done
```

Each `--send` re-simulates first, prints the transaction hashes and reads the proposal back. After the admin approves (nodes apply an approval from the next epoch, 10 to 15 minutes after the transaction), upload the soil truth sources with `scripts/evalpool-build-truth-source.ts <NAME> intents/truth-sources/<NAME>.open-meteo.yaml` and `scripts/evalpool-upload.ts`, and build question pairs for the judgment intents. A pending proposal can be edited by proposing the same name again, and withdrawn with `withdrawProposal(name)`; the bond comes back on approval, rejection or withdrawal (`withdrawMinerBond()` after 2 days).

## 7. Limitations, in one place

- None of the judgment pools has 5 contributors, so none of the uploaded question pairs is used for ranking yet.
- Forecast, storm and NDVI rows are correct as of the build time and age. There is no expiry field.
- Storm risk grades and NDVI classes in `chosen` are our stated rules, not official scales.
- The `attested` class on the rows means "has a source URL". It is not a check by the node that the content is true.
- The AQ truth source is probably unused because that intent is scored as judgment; see section 3.
- The soil intents' truth sources depend on the node's request builder resolving a city to coordinates, as the temperature source does.
- Propose-intent's `getIntentProposal` read-back was written for a layout deduced from an empty answer and has not been seen on a real proposal.
- The repo's `tsconfig.json` includes only `src`, so `npx tsc --noEmit` does not check `scripts/` or `test/`. The files in this area were checked with an extended config kept outside the repo (no errors). Adding `"scripts"` and `"test"` to `include` would make that routine; that file is not ours to change.

## 8. Reproduce

```
npx tsx scripts/evalpool-build-weather.ts                  # both weather files, about 2.5 minutes
npx tsx scripts/evalpool-build-satellite.ts --cache evalpool/cache   # 34 MODIS calls; the cache holds the answers used here
npx tsx scripts/evalpool-build-captions.ts                 # about 1 minute
npx tsx scripts/evalpool-upload.ts <INTENT> evalpool/pairs/<INTENT>.jsonl --dry-run
npx tsx scripts/evalpool-status.ts --all
npm test
```

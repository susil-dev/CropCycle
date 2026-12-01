# CropCycle Farm Signals (Miners track) and failure-mode evaluation material (Evaluators track)

Two entries that come out of building CropCycle (Apps & Agents, Mission 06). Network: Ethereum Sepolia testnet, Telegraph H2 node `http://13.237.89.59:7148`. Wallet `0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd`.

**Disclosure.** CropCycle is this miner's first buyer, and the evaluation material below covers intents the miner serves (`NEWS_SEARCH_GENERAL`, `WEATHER_FORECAST_VERIFY_GENERAL`). We say so here because it matters when you judge the material. Every better answer comes from a public source anyone can re-fetch, the worse answers are built by rule, and none of it mentions or favours this miner's wording.

## What we found before building (30 Nov 2026)

| Finding | Evidence |
|---|---|
| Judgment intents are scored by a generic model that rewards how an answer reads, not whether it is right. | bounties #227: a "reverted" and a "succeeded" answer for the same transaction scored 0.345 and 0.344. |
| Ranked miners on our intents score low, and off-topic feeds rank. | `/api/miners?status=active`, epoch 89: the top `STORM_ALERT_GENERAL` score is 0.19, and "USGS Significant Quakes" ranks 5th; the top `NEWS_SEARCH_GENERAL` scores are 0.19, and "Spaceflight Article Search" ranks 2nd. |
| Apps buying weather get answers for the wrong place. | bounties #211: storm checks for Makassar answered with a cyclone in India; "Kerman, California" answered as Kerman, Iran. |
| Schema-shaped empty answers are billed. | bounties #234 (FACT_CHECK). |
| `NEWS_SEARCH_GENERAL`'s evaluation pool is thin: 132 rows from 4 contributors, against 1006 rows from 9 on `WEATHER_FORECAST_VERIFY_GENERAL`. (The node reports `min_submitters: 3`, so the pool was already in use; older docs said 5.) | `GET /api/evalpool/status?intent_id=<intent>` on 30 Nov 2026. |
| Comparator modules are no longer accepted; deterministic intents are scored by the node's checker against truth sources. | bounties #229. |

So the useful work is: a miner that cannot be wrong about *where*, and evaluation material that teaches the ranking model the failures above.

## Miner: CropCycle Farm Signals

Code: `miner/core.ts`, `miner/records.ts`, `miner/netlify/functions/`. YAML: `miner/public/miner.yaml` (5 intents). Tests: `test/miner.test.ts` (19).

| Intent | Endpoint | Answer |
|---|---|---|
| `WEATHER_FORECAST_GENERAL` | `/v1/forecast` | Open-Meteo daily forecast over the window, plus farm notes and model spread |
| `STORM_ALERT_GENERAL` | `/v1/storm` | Risk from the place's own gusts, rain and thunderstorm codes |
| `WEATHER_CHECK_TEMPERATURE` | `/v1/temperature` | Median of Open-Meteo, ECMWF IFS 0.25 and the nearest METAR (≤ 50 km, ≤ 3 h) |
| `WEATHER_FORECAST_VERIFY_GENERAL` | `/v1/verify` | ERA5 record for a past day, cross-checked with NASA POWER |
| `NEWS_SEARCH_GENERAL` | `/v1/news` | GDELT DOC 2.0, last 14 days, titles and links only |

What is unusual about it:

1. **Place guard.** Every answer's summary names the resolved place and its coordinates. When a bare name is ambiguous, it lists the other places with that name and how to choose one, for example: `Place: Kerman, Iran (30.28, 57.08). "Kerman" also names Kerman, California, United States; send "name, region or country" or "lat,lon" to choose another.` A buyer can now catch the #211 failure before acting on it.
2. **Scored the way the network scores.** `WEATHER_CHECK_TEMPERATURE` is checked against the median of truth sources, so the miner answers with the median of three independent readings and lists them.
3. **A record is not a forecast.** `/v1/verify` refuses today and future days with a 400, so a caller is never charged for a forecast passed off as a record. Recent days, before ERA5 is published, are labelled as Open-Meteo analysis.
4. **Shows its working.** The forecast reports whether ECMWF and GFS agree on the high. The record reports whether NASA POWER agrees. Each answer carries its upstream URL.
5. **Farm notes.** The forecast summary includes frost days, heat-stress days (35 °C or more), and the first calm, dry day to spray (gusts under 25 km/h, under 1 mm of rain).
6. **Fails honestly.** Unknown place: 404. Bad date: 400. Upstream down: 502. Each is a real HTTP error, so the caller is not charged. Free APIs get one retry on a network error, a 5xx or a 429.

Measured on 1 Dec 2026, live sources, from this machine: storm 2.4 s, forecast 1.4 s, temperature 0.5–1.2 s, verify 0.9–2.8 s.

### State and what is left

| Step | State |
|---|---|
| Code, YAML, tests | Done. 235 tests pass across the app (`npm test`), typecheck clean. |
| Deploy to `cropcycle-miner.netlify.app` | Done 2026-12-01 (deploy `6b0f08f2356aba3a78425df2`): 6 functions, including `/v1/temperature` and `/v1/verify`. Not checked from outside, because the site still has team-login protection on and this machine cannot open `*.netlify.app`. |
| Site visibility | Public (production and previews). Endpoints checked from outside on 2026-12-01: all 5 answer 200. |
| Register on chain | Done 2026-12-01 by the owner: registration **6308**, 5 intents, bond 1.40 test USDC. Approve tx `0xca2f1f3449fc3a090c588fde855c702b722cd737068b572ad77c2bac3580287b`, register tx `0xe38a7faddec122367aebea067078c69b6d5e0b58aa6503077be8bb0bf2ac2181`. Node activation: check `curl http://13.237.89.59:7148/api/miners/6308`. |

## Evaluation material: pairs built from real failures

Generator: `scripts/evalpool-build-failure-modes.ts`. Output: `evalpool/pairs/NEWS_SEARCH_GENERAL.jsonl` and `evalpool/pairs/WEATHER_FORECAST_VERIFY_GENERAL.jsonl`. Each has a `.meta.json` that lists every row's failure mode and, for weather, both sources' values. Every upstream response is cached in `evalpool/cache/`, so a re-run gives the same file.

The better and worse answers in a pair use one template. The only difference between them is the mistake, so a model cannot learn a style shortcut.

### `NEWS_SEARCH_GENERAL`: the thinnest pool among our intents

Better answer: the GDELT DOC 2.0 article list for a farm-news query, newest first, over the last 3 months (40 queries: pests, livestock disease, prices, weather impacts, six continents). A query is kept only if it returns at least 3 articles. GDELT was throttling on 30 Nov 2026 (429s and empty answers on a 14-day window), so the builder widens the window, retries, does not cache empty answers, and skips a query that keeps failing.

| Worse answer (mode) | Seen where |
|---|---|
| `off_topic`: real, recent articles on an unrelated subject (launches, football, phones) | CropCycle's paid ledger: "Spaceflight Reports Search" answered a crop-pest question |
| `wrong_subject`: real farm news, but for a different topic and region | A feed that ignores the query (#211) |
| `empty_shape`: every field present and empty, while articles exist | #234 |

### `WEATHER_FORECAST_VERIFY_GENERAL`

Better answer: the ERA5 daily record (Open-Meteo archive), **kept only where NASA POWER agrees**: high and low within 3 °C, and rain under 1 mm in both or within max(3 mm, 50%). Places: 16 pairs of places that share a name (Kerman, Paris, Hyderabad, Perth, London, Córdoba, Valencia, Santiago, Lagos, Florence, Toledo, Durango, San Jose, Birmingham, Salem, Victoria). The prompt always names the intended place in full.

| Worse answer (mode) | Seen where |
|---|---|
| `homonym`: the record of the same-named place, with that place echoed back | #211 (Kerman, California → Kerman, Iran) |
| `date_shift`: the day before or after, only where it differs by 4 °C or more, or turns a dry day wet | Off-by-one-day errors from time-zone boundaries |
| `unit`: the right record in °F, labelled °C | Unit slips |
| `empty_shape`: the intent's fields present, every value null | #234, #211 (PREFLIGHT: shaped, all null) |

### What was built (30 Nov 2026)

| File | Rows | Worse-answer modes | Checks |
|---|---:|---|---|
| `NEWS_SEARCH_GENERAL.jsonl` | 26 | off_topic 11, empty_shape 9, wrong_subject 6 | 20 distinct worse answers; the only repeats are the 3 empty shapes. Most similar prompts 72% (node limit 85%). 14 of 40 queries were skipped because GDELT kept answering 429 from this network. |
| `WEATHER_FORECAST_VERIFY_GENERAL.jsonl` | 60 | homonym 20, unit 29, date_shift 4, empty_shape 7 | 44 candidate days dropped because ERA5 and NASA POWER disagreed or one was missing. Most similar prompts 77%. |

Both pass local validation. **Uploaded 2026-12-01, signed by the wallet above (no gas):**

| Intent | Received | Accepted | Rejected | Pool after |
|---|---:|---:|---:|---|
| `NEWS_SEARCH_GENERAL` | 26 | 26 | 0 | 5 submitters (was 4); 132 eligible + 26 admitted rows |
| `WEATHER_FORECAST_VERIFY_GENERAL` | 60 | 60 | 0 | 10 submitters (was 9); 1006 eligible + 60 admitted rows |

The node's responses are logged verbatim in `evalpool/uploads.log.jsonl`. Admitted rows become eligible at an epoch rollover; check with `GET /api/evalpool/submissions/mine?submitter=0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd`.

### Reproduce

```bash
cd apps/cropcycle
npx tsx scripts/evalpool-build-failure-modes.ts all     # or: news | verify
npx tsx scripts/evalpool-upload.ts NEWS_SEARCH_GENERAL evalpool/pairs/NEWS_SEARCH_GENERAL.jsonl   # signed, no gas (owner)
curl -s "http://13.237.89.59:7148/api/evalpool/status?intent_id=NEWS_SEARCH_GENERAL"
```

Limits: news and recent records age, so a row is correct as of `built_at` in its `.meta.json`. ERA5 is a reanalysis, not a station reading. Agreement with NASA POWER (also a model product) filters out gross errors, not small ones. Licences: Open-Meteo / ERA5 CC BY 4.0, NASA POWER public domain, GDELT open with attribution (titles and links only, no article text).

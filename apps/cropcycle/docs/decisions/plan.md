# Plan stage: decisions, assumptions, findings

Files: `src/stages/plan.ts` (gathering and the report), `src/engine/cropScore.ts` (pure scoring), `src/engine/season.ts` (date helpers), `src/fallback/weather.ts` (Open-Meteo forecast, storm derivation, air quality, archive normals), `src/fallback/soil.ts` (SoilGrids), `test/plan.test.ts`, `test/fixtures/plan-crops.json` (a temporary 14-crop file, used before `src/data/crops.json` existed), `scripts/try-plan.ts`.

Entry point: `runPlan(farmId, opts?)`. Besides `season_start`, `opts` has optional `irrigated` (true / false / not given), `crops` and `rotations` (to override the rule database, for tests or a temporary file) and `explain` (default true).

## 1. What is gathered, and from where

All eight asks run in parallel (`Promise.all`). Each goes through `buy()` and ends up in `evidence`. Every number in `conditions` is stored as `{ value, ask_id, source }`, with the unit in the key name (for example `soil_ph`, `season_next_90d_rain_mm`).

| Condition | Intent and params | `need` | Cache | Fallback |
|---|---|---|---|---|
| 10-day forecast | `WEATHER_FORECAST_GENERAL {location: farm.location, window_hours: 240}` | temp_max_c, temp_min_c; sanity: max >= min, abs < 60 | 6 h | Open-Meteo forecast, daily, mapped to the intent's fields plus an extra `daily` array |
| Storm risk | `STORM_ALERT_GENERAL {location, window_hours: 240}` | risk_score, risk_level; sanity: score in 0-1 | 6 h | derived from the same Open-Meteo forecast (fetched once and shared) |
| Air quality | `AIR_QUALITY_INDEX_GENERAL {location}` (see section 6) | aqi | 3 h | Open-Meteo air quality: `aqi` (US AQI), `pm2_5_ugm3`, `pm10_ugm3`, `ozone_ugm3` |
| Satellite | `SATELLITE_IMAGERY_ANALYSIS_GENERAL {location: "lat,lon" (2 dp), question}` | summary | 72 h | none |
| Soil | `SOIL_PROPERTY_LOOKUP {location: "lat,lon"}`, `quoteOnly` | ph, texture | n/a | ISRIC SoilGrids v2 |
| Season normals | `SEASONAL_CLIMATE_NORMAL {location, start, days: 540}`, `quoteOnly` | daily | n/a | Open-Meteo archive, 5-year average |
| Pest news | `NEWS_SEARCH_GENERAL {query: "locust swarm OR armyworm OR crop pest outbreak OR crop disease outbreak <region> <Month Year>"}` | answer | 12 h | none |
| Seasonal outlook | `RESEARCH_QUERY_GENERAL {question}` (ENSO / monsoon / rainy-season outlook, above / near / below normal) | answer | 72 h | none |
| Summary rewording | `CHAT_COMPLETION_GENERAL {message}`, stage `explain` | reply | none | none (the template is kept) |

I checked every schema on the live node first (2026-11-12). `WEATHER_FORECAST_GENERAL` returns one high, one low, the peak rain probability and a condition for the whole window, not daily values. So a paid answer gives the engine only the window minimum. The fallback adds a `daily` array, and the sowing-window logic uses it when it is there.

The satellite location is sent as coordinates rounded to 2 decimals (about 1 km), because a place name is ambiguous for imagery. News and outlook queries use the region part of the place name ("Punjab, India"), so no farm-level detail goes into public requests.

`SEASON_DAYS = 540`: the climatology covers 540 days from the season start. This is enough for a long cycle and for searching for a later sowing date up to 180 days ahead.

## 2. Scoring model (`src/engine/cropScore.ts`)

### Hard limits (limiting factors): the crop goes to `rejected` with the reason

1. **Perennial orchard or plantation crop** (`category` fruit or beverage). These are multi-year planting decisions, not something to sow this season. Cherry and mango came out on top in Nakuru before this rule: that was silly, because nothing models chill hours or establishment years. Cassava, sugarcane and sweet potato stay in (field crops of a year or less).
2. **Establishment temperature**: the mean of the first 14 days must be inside the crop's absolute temperature range ("Too cold to establish now"). This rule is what makes Iowa reject almost everything in November.
3. **Season mean temperature** over the crop's own cycle must be inside the absolute range.
4. **Winter survival** (replaces the single -8 C threshold; see section 10.1):
   - **Too late to establish before winter**: when the cycle has a real winter (the coldest-fortnight mean minimum is below 0 C), the crop must collect at least 300 degree days (base 0 C) before winter starts. Winter starts on the first day the 15-day mean temperature drops below 3 C.
   - **Winter-kill**: a frost-tolerant crop must survive the coldest-fortnight mean minimum, judged against a *derived* hardiness limit.
   - **Too much frost**: more than 20 expected frost days for a crop that is frost-tolerant but not winter-hardy.
5. **Frost** for frost-sensitive crops: 2 or more expected frost days in the cycle (frost day = daily minimum <= 0 C; expected days = the sum of per-day frost probabilities across the 5 sample years).
6. **Too wet**: season rain above `rain_abs_max`.
7. **Too dry** only when the caller says the farm is rain-fed (`irrigated: false`).
8. **Would not mature**: fewer than 60% of `gdd_to_maturity` reached within `cycle_days_max`.

### Cycle length at this place

The cycle length is the day the crop's GDD total is reached (base `gdd_base_c`, from the daily normal mean temperature), clamped to [`cycle_days_min`, `cycle_days_max`]. Season temperature, rain and frost are then computed over that cycle only. A 47-day radish and a 333-day cassava are therefore each judged on their own window, not on one fixed "season".

### Weighted factors (each 0-1; `WEIGHTS` in one exported constant)

| Factor | Weight | Why this weight |
|---|---|---|
| temperature | 0.30 | The main driver of where a crop can grow; best-quality data (5-year daily normals) |
| water | 0.25 | Second driver; lower than temperature because irrigation is unknown |
| cycle | 0.15 | Whether it matures in time and stays in range; partly overlaps temperature |
| frost | 0.10 | Separate from mean temperature: one frost kills sensitive crops |
| ph | 0.08 | Real but correctable (lime), and only a 250 m model estimate |
| texture | 0.07 | Coarse three-class texture from a model; a preference, not a limit |
| air | 0.03 | One current reading stands in for a whole season, so it gets low weight |
| storm | 0.02 | Near-term: it mainly moves the sowing date, not the choice of crop |

- **temperature** = (mean of the daily trapezoid scores over the cycle + the trapezoid score of the worst 30-day running mean) / 2. A plain trapezoid of the season mean let a 333-day cassava cycle in Punjab average a cold January with a hot June and score "optimal". The worst-month half follows ECOCROP's limiting-month idea. I did not use the minimum alone, because that is too harsh on winter wheat at a 10.7 C January (ECOCROP's optimum minimum of 15 C is conservative for vegetative growth).
- **water** = trapezoid of season rain over the cycle against the crop's rain range. With `irrigated: true`, a shortfall scores 1. When irrigation is not known and rain is below `rain_abs_min`, the score is 0, a risk "Needs irrigation" is added, and a **rain_deficit** adjustment of up to -12 points is applied, proportional to the share of the minimum that is missing. Without that adjustment, paddy rice in dry-season Nakuru scored as high as crops that only need a little extra water.
- **cycle** = (min(1, GDD reached / GDD needed) + share of cycle days whose 15-day mean is inside the absolute range) / 2. Frost-tolerant crops count cold days below the minimum as half (dormancy).
- **frost**: frost-sensitive = 1 - F/2 (rejected at F >= 2). Frost-tolerant = 1 up to 20 frost days, then falling linearly to 0.3 at 100 days.
- **ph** = trapezoid. **texture** = 1 if the texture is listed, 0.5 one class away (light-medium-heavy), 0.1 two away, 0.4 for organic soil when not listed.
- **air**: ozone excess = clamp((O3 - 80 ug/m3) / 80). 80 ug/m3 is about 40 ppb, the AOT40 threshold. AQI excess = clamp((AQI - 100) / 150) x 0.5. The penalty is the larger of the two, times 1 / 0.6 / 0.3 for high / medium / low `ozone_sensitivity`.
- **storm** = 1 - risk_score x (0.5 / 0.3 / 0.15 for low / medium / high waterlogging tolerance). Seedlings that tolerate waterlogging poorly suffer most from a heavy-rain storm at establishment.

**Missing data**: a factor without data is left out, and the remaining weights are renormalised. The `weight` in each `factors[]` entry is the renormalised share. Without season normals, temperature, water, frost and cycle all drop out, no climate rejection can happen, and the report says to treat the ranking as soil-only. Nothing is scored as 0 or 1 by default.

### Additive points (shown in `factors` with `weight: 0`; `score` 1 = bonus, 0 = penalty; the points are in `why`)

- **Rotation**: every `RotationRule` whose `previous` matches the previous crop and whose `next` matches the candidate adds its `effect`. A side matches when all its given keys (family, id, category, nitrogen_fixer) are equal. If no rule matched and it is the same crop again, a default -5 applies. `rotations.json` did not exist during my runs, so only the default rule was active (the report says so).
- **Keyword rules** (below).
- **Nitrogen-fixer bonus** (+8, intermediary crops only) when the main crop is a heavy feeder (cereal, sugar or fibre category).
- **Large rain-fed farm** (`LARGE_RAINFED_HORT_POINTS`, -15): potato and the horticultural categories (vegetable, spice) on a farm declared or planned as rain-fed and larger than `LARGE_RAINFED_HA` (200 ha). See section 12.

Final score = clamp(weighted 0-100 + points, 0, 100), rounded to 0.1. Ties break by name.

## 3. Keyword rules (`KEYWORD_RULES`, the only way text answers can move a score)

Text from an untrusted answer is never used. The report lists it in `assumptions` as unavailable. Matching is per sentence and case-insensitive. A term matches as a word prefix ("locust" matches "locusts", "flood" matches "flooding"). A sentence containing a negation word (no, not, none, nor, neither, without, absence, absent, unlikely, free of, ruled out) is skipped. At most one hit per rule per crop. Each hit adds a `keyword:<rule>` factor that quotes the sentence and the ask id, plus a plain risk.

| Rule | Source | Terms | Applies to | Points |
|---|---|---|---|---|
| pest_named | pest news | each of the crop's `key_pests`, plus its last word if 6+ letters ("fall armyworm" -> "armyworm") | all | -8 |
| locusts | pest news | locust | all | -5 cereal/forage, else -3 |
| waterlogging_seen | satellite | waterlog, flood, standing water, inundat, ponding, saturated soil | waterlogging tolerance not high | -6 low, -2 medium |
| dryness_seen | satellite | drought, water stress, moisture stress, dry soil, parched | drought tolerance low | -4 |
| dry_outlook | outlook | el niño / el nino, below-normal/below-average rain, deficient, drought | drought tolerance low | -4 |
| wet_outlook | outlook | la niña / la nina, above-normal/above-average rain, excess rain | waterlogging tolerance low | -3 |

Pest-rule hits also become report `alerts` ("Pest report: news mentions X (sentence)"), at most 3.

## 4. Sowing window and harvest

The sowing window starts on the first forecast day from which the next 3 days have no HIGH/SEVERE storm day and no frost (min <= 0 C for frost-sensitive crops, <= -5 C for frost-tolerant ones), and lasts 14 days. With only a window-level answer (a paid forecast has no daily values), a HIGH/SEVERE storm or a frost in the window pushes sowing 10 days out. When the season start is more than 9 days ahead, the forecast is not used for the window. Harvest = window start + cycle length to window end + cycle length.

When fewer than 3 main crops pass, `nextViableWindow` re-scores at +30, +60 ... +180 days on the same normals and reports the first date where at least 3 crops pass. Iowa: around 2027-03-12.

## 5. Intermediary crops

For the top main crop: its listed `intercrops` (scored as if sown with it) plus every crop with category `cover` or `cycle_days_max <= 70` that is not the main crop's family and whose minimum cycle fits the gap (365 - main cycle - 14 days). These catch and cover crops are scored as sown 7 days after the main harvest, with the main crop as the "previous" crop for rotation. Cover crops are never offered as main crops. The top 5 are returned, labelled "Intercrop, sow with X" or "Catch/cover crop after the X harvest".

## 6. Probe findings on the live node (2026-11-12)

- **AIR_QUALITY_INDEX_GENERAL**: every `params` object (`{location}`, `{city}`, `{location:"lat,lon"}`, `{lat,lon}`, `{foo}`) is refused with `400 no_input_schema: send it as a free-form query`. `{}` gives `400 query is required`. The free-form form `{"intent":"AIR_QUALITY_INDEX_GENERAL","query":"Ludhiana, India"}` (and `"air quality index at 30.90,75.85"`) quotes $0.01. Its 21 miners include an EPA-AQI-from-Sensor.Community miner and several Open-Meteo-based ones. **`buy()` only sends `{intent, params}`, so this intent cannot be paid through the gateway today**: the ledger shows a refused quote and the Open-Meteo fallback. Proposed gateway change (not my file): an optional `query` in `BuyOptions`, sent as `{intent, query}`. (Done since: `buy()` has `query`. It has no response format either, so every answer is raw; since 2026-12-01 the `raw: rawAqi` reader takes `aqi`, or "AQI of about N" from the text, before the 0-500 check. See `docs/decisions/monitor.md`.)
- `QUESTION_ANSWERING_GENERAL` also publishes no schema and behaves the same way, so I used `CHAT_COMPLETION_GENERAL {message}` (schema: `reply`, `verdict`, `brief`) for the summary. (In the paid run the TxLens miner answered raw with `answer` instead of `reply`, ledger row 154, and the answer was discarded. Since 2026-12-01 `rawReply` accepts `answer` as `reply`, and the reply must name the first-ranked crop, R4-10. The intent is quote-only in `src/routing.ts`, so this applies only with `CROPCYCLE_QUOTE_ONLY=off`.) During one run its quote failed with "could not route this question now".
- `SOIL_PROPERTY_LOOKUP` and `SEASONAL_CLIMATE_NORMAL` (intents we want, which do not exist) give the same `no_input_schema` 400 for params, but **as a free-form `query` they quote $0.01**: the node would route them to some general miner. We do not use that, because nothing would check the shape of the answer.
- `STORM_ALERT_GENERAL.risk_level` allows LOW / MODERATE / HIGH / SEVERE.
- The wallet has a key but no USDC or escrow, so the first ask switches paying off and the rest are quoted. Because the asks run in parallel, several of them try escrow at the same moment (one "escrow refused" line each) before `payingOff` is set. This is harmless.

## 7. Fallback formulas

- **Storm risk per day** = max(gust part, rain part, thunder part). Gust part = clamp((gust_kmh - 40) / 60): 0 at 40 km/h, 1 at 100 km/h. Rain part = clamp((rain_mm - 10) / 60): 0 at 10 mm/day, 1 at 70 mm/day. Thunder part = 0.6 for WMO code 95, 0.8 for 96 and 99 (hail). Window risk = the worst day. Levels: LOW < 0.25 <= MODERATE < 0.5 <= HIGH < 0.75 <= SEVERE. The 40/100 km/h points follow the Beaufort scale (gale 62+, storm 89+), and 70 mm/day is a common heavy-rain warning level.
- **Forecast mapping**: temp_max_c = the max of the daily maxima, temp_min_c = the min of the daily minima, precipitation_probability_pct = the peak daily probability, condition from the WMO codes (snow only for codes 71-77 and 85-86; 80-82 are rain showers, which an early version wrongly called snow).
- **Season normals**: one archive call covers the last 5 start years whose 540-day window ended at least 7 days ago (archive lag). For 2026-11-12 these are windows starting in 2020-2024. Each season day is averaged across those years (mean temperature, minimum temperature, rain). `frost_prob` is the share of years with a minimum <= 0 C.
- **SoilGrids**: phh2o, clay, sand, silt, soc at 0-5, 5-15 and 15-30 cm, averaged by layer thickness (5/10/15), each divided by its `d_factor` (pH x10 -> pH; g/kg -> %; soc dg/kg -> g/kg). Texture class: organic if SOC >= 120 g/kg; heavy if clay >= 35%; light if sand >= 70% and clay < 15%; otherwise medium. Order of tries: the point (with one retry inside the fetch), then the point nudged 0.02 degrees north, east, south and west; then give up.
- **Observed**: early in the session SoilGrids returned all-null values for every point I tried, including Wageningen. Later it returned data for Ames and Nakuru but still nulls around Ludhiana (all five points). That run reports "Soil data unavailable: soil pH and texture factors left out and weights renormalised".

## 8. Real runs (2026-11-12, season start today, real `src/data/crops.json`, 49 crops; no rotations file; wallet unfunded so every value came from a fallback)

Ludhiana, Punjab (previous crop rice), irrigation not known:
1. Field pea 60.8; 2. Cassava 60.5; 3. Onion 59.4 (then barley, berseem, lentil, carrot, sunflower). Alert: very poor air quality (US AQI 169, PM2.5 94). Soil unavailable.

Ludhiana, `irrigated: true` (Punjab's rabi crops are almost all irrigated):
1. Field pea 99.5; 2. Onion 95.7; 3. Barley 91.0 (then carrot, berseem, lentil, mustard 88.9, wheat 88.2). All rabi crops. Maize, pearl millet, mung bean, groundnut, sesame and squash are rejected for lack of heat; turmeric is too cold to establish.

Ames, Iowa (previous crop maize): **no main crop**. 36 of 36 seasonal crops fail a hard limit, mostly "too cold to establish now" (14-day mean 3.4 C); barley fails on winter-kill (coldest fortnight minimum -12.6 C). Alerts: frost forecast (-0.9 C, 3 frost days), and "Sowing now is not advisable ... earliest date where at least 3 crops pass: around 2027-03-12 (Onion, Berseem clover, Barley, Alfalfa, Wheat)".

Nakuru, Kenya (previous crop maize):
1. Pigeon pea 83.9; 2. Cassava 75.5; 3. Lentil 70.2 (then sorghum, chickpea, berseem, oats, sunflower). Mid-November is the end of the short rains (about 510 mm expected over pigeon pea's 260 days), so drought-tolerant crops lead. Maize and beans, the usual Nakuru crops, are sown with the March-April long rains. Intermediary for pigeon pea: sorghum (intercrop), buckwheat (catch crop after harvest), maize (intercrop).

Engine changes these runs prompted (I fixed the engine, not the output): cover crops excluded from the main ranking; perennial fruit and beverage crops excluded; temperature fit changed from the trapezoid of the season mean to the daily mean plus the worst month (cassava had topped Punjab); winter-kill rule added (barley and berseem had passed in Iowa); rain-deficit points added (rice had passed in dry-season Nakuru).

## 9. Limitations

- **Rain-fed by default, and irrigation is the deciding unknown.** In a dry season, a rain-fed score favours long-cycle or drought-tolerant crops (cassava ranks second in rain-fed Ludhiana). `Farm` has no irrigation field. I added `opts.irrigated`, but the CLI and dashboard do not pass it yet. Suggested change (not my file): an optional `irrigated?: boolean` on `Farm`.
- **Rain ranges**: `types.ts` says the ranges are per crop cycle. The values in `crops.json` are ECOCROP's figures, compared here against rain over the crop's own cycle (as ECOCROP's model does over its growing period). Rain over a long cycle can include a wet season that a short crop would miss.
- **Normals are a 5-year average** of reanalysis (ERA5-based Open-Meteo archive, about 0.25 degree cells), not a seasonal forecast. Frost at a field is under-counted (Ludhiana shows 0 frost days; real ground frost happens in some Januarys).
- **No cultivar data**: species-level ranges only. Winter hardiness is derived from category and absolute minimum (section 10.1), not measured per crop, and vernalisation, photoperiod and chill hours are not modelled.
- **Air quality** is one current reading.
- **Text intents** (satellite, pest news, outlook) only ever act through the six keyword rules. With the wallet unfunded they were unavailable in every run, so the keyword rules are covered only by unit tests.
- **Soil** is a 250 m model estimate and SoilGrids is often unavailable. When it is missing, soil factors are left out.
- **The summary** is a deterministic template. A miner's rewording is used only if it is trusted, non-empty and names the same top crop. It never changes the ranking.

## 10. Fixes after independent review 1 (docs/review/rubric-score-1.md)

### 10.1 Winter survival (review W2: "berseem is the best fit at Hays, Kansas in November")

The rule database has no winter-hardiness field. I did not edit `crops.json` (not my file). Instead, hardiness is derived from the existing fields by `winterHardiness()`:

| Class | Which crops | Survives a coldest-fortnight mean daily minimum down to |
|---|---|---|
| sensitive | `frost_tolerant: false` | 0 C (and the 2-frost-day rule) |
| hardy | `frost_tolerant: true` and category `cereal` or `cover` (wheat, barley, oats, hairy vetch) | -15 C (`HARDY_LIMIT_C`) |
| tender | every other frost-tolerant crop (berseem, field pea, onion, carrot, mustard, cabbage, garlic, alfalfa) | `temp_abs_min` - 6 C (`TENDER_MARGIN_C`), e.g. berseem -3 C, field pea -2 C; also rejected above 20 expected frost days |

Why these numbers:
- A coldest-fortnight *mean* minimum of -15 C means single nights near -25 C. Hardened winter wheat and rye survive that, usually under snow.
- For tender crops, a fortnight mean minimum of -3 C means single nights around -8 to -10 C, which is about where berseem, pea and carrot foliage dies.
- Punjab's coldest fortnight (mean minimum about 6 C, model frost days about 0) passes every class.

**Too late to establish before winter.** A crop sown before winter must first establish and harden. When the cycle contains a real winter (coldest-fortnight mean minimum below 0 C), the crop must collect at least 300 degree days (base 0 C, `PREWINTER_GDD`) between sowing and winter onset. Winter onset is the first day whose 15-day mean temperature is below 3 C (`WINTER_ONSET_MEAN_C`). Winter-wheat guidance asks for about 3 leaves and 1-2 tillers before winter, roughly 300-450 degree days, so this is the low end. The rule is what makes a mid-November sowing in Kansas or Iowa a "too late" rejection, while a 1 October Kansas sowing passes.

**Dormancy.** For frost-tolerant crops, days whose mean temperature is below 3 C are left out of the temperature fit and the season-mean limit. The crop is dormant then, and those days are judged by the survival rules instead. Without this, winter wheat at Hays scored about 23/100 because its ECOCROP optimum (15-23 C) was compared with the January mean.

Known misclassifications from the derived rule:
- Oats count as hardy, but real winter oats die near -10 C.
- Garlic, alfalfa and winter canola count as tender, but they are hardier than that.
- Lentil is `frost_tolerant: false` in the data, although winter lentil exists.

A `winter_hardiness_c` field per crop in `crops.json` would replace the derivation. I recommend the data owner adds it.

### 10.2 Ties and saturation (review W3: Sorriso "Maize 100, Pearl millet 100, Sorghum 100")

- **Centred fit.** Temperature and water now use `centred()`: 1 at the middle of the optimal range, 0.8 (`OPT_EDGE_SCORE`) at its edges, and linear to 0 at the absolute limits. A crop sitting at the edge of its optimum no longer scores the same as one at the centre. Water surplus already lowered the score above `rain_opt_max`; with the centred shape it now does so inside the optimum too.
- **Soft cap.** Above 90, the score is compressed to `90 + 10 x (1 - e^-(x-90)/10)`. Rotation and other bonuses therefore no longer pile several crops up at exactly 100, and the order is preserved.
- **Tie-break.** For an equal score, the crop with the better weakest weighted factor ranks first (`robustness`), then the one with fewer listed risks, then the name (only for exact ties). The weakest factor is used because it is the limiting factor, the one most likely to fail in a bad year.
- **Tie wording.** When the leading crops are less than 1 point apart (`TIE_MARGIN`), the summary says they "score the same within the model's precision ... treat them as equally suitable" instead of implying an order.
- **Cycle length.** Heat can now shorten a cycle only down to the midpoint of the crop's published range, not to `cycle_days_min`. The degree-day model made soybean a 92-day crop at Sorriso, so its water was counted over too short a window. Soybean is photoperiod-driven and does not speed up with heat; Mato Grosso soybean runs about 100-120 days. The change also moves the Punjab wheat harvest from mid-March to about late April, nearer the real April harvest (review W1 mentioned an early harvest).
- **Stored soil water.** 50 mm (`STORED_SOIL_WATER_MM`) of plant-available water at sowing is now added to season rain for the water factor and the rain limits. Without it, rain-fed winter wheat at Hays (season rain 284 mm against ECOCROP's 300 mm minimum) was rejected, although Kansas dryland wheat grows on fallow-stored water.

### 10.3 Land check (review W12: a plan for the open Pacific)

- New ask: `ELEVATION_LOOKUP {location}`, quote-only. The fallback is Open-Meteo's elevation API (Copernicus 90 m DEM), called once for the farm and four points about 5 km away (0.05 degrees N, E, S, W).
- The plan refuses with "Not farmland ..." when all five heights are exactly 0 m or missing (Open-Meteo answers `nan`, not valid JSON, at the poles; `getJson` maps it to null) **and** SoilGrids gave no soil (no data at any probe point, or no answer).
- Real coastal and below-sea-level land is not refused: the Flevoland polder is -5 m, the Barisal delta 5 m, and any soil answer counts as land.
- The five-point check exists because SoilGrids was down during the whole verification run. A single 0 m point plus "soil did not answer" would also have refused a beach-front farm.
- If the elevation call itself fails, nothing is refused.

### 10.4 Soil deadline (review R2: plans of 4-8 minutes)

`soilGrids()` now has one 20 s deadline (`SOIL_DEADLINE_MS`) across all five points. Each request gets the time left, with no retries of its own, and is also raced against a timer. It returns a status: `ok`, `no_data` (all points answered with nulls; evidence for the land check), or `failed` (deadline or errors; says nothing about land). With SoilGrids down, every plan took 20.5 s instead of minutes, and the report says "Soil data unavailable (... deadline of 20 s reached ...)".

### 10.5 Season start validation (review W9)

`validateSeasonStart(s)` is exported from `src/engine/season.ts` and re-exported from `src/stages/plan.ts`, so the server can return 400. It returns the problem text, or undefined when the date is usable.
- The date must be a real calendar date. Round-tripping through `Date` refuses `2026-02-30`, `2026-99-99` and `garbage`.
- It may lie at most 30 days in the past, so a crop sown recently can be re-planned.
- It may lie at most 365 days ahead: the normals need 5 complete past windows, and nothing further out is more informative.

`runPlan` throws an `Error` with that text. A climate archive failure that cannot change on a retry (4xx, "no data", invalid date) now says so instead of "run again in a few minutes". Storm and frost alerts from the 10-day forecast are no longer shown when the season start is outside the forecast window.

### 10.6 Storm thresholds (review W7)

This is a small change, kept because it removes the alert fatigue the reviewer saw at Sorriso. The derived storm risk now uses the season normals (mean daily rain over the first 10 days):
- The rain part starts at max(10, 3 x normal daily rain) mm instead of a fixed 10 mm.
- In a wet season (normal daily rain at least 3 mm, about 90 mm a month), a plain thunderstorm code (95) counts 0.35 (MODERATE) instead of 0.6 (HIGH), because Open-Meteo forecasts code 95 on most wet-season days in the tropics.
- Hail codes (96, 99) and gusts are unchanged.

The storm fallback shares the normals call, so this costs no extra request. Without normals, the fixed thresholds apply. The monitor stage's own 72-hour storm formula (`src/fallback/current.ts`) is not mine and is unchanged.

**Frost factor for hardy crops.** A winter-hardy crop that has passed the winter-survival rules now scores 1 on the frost factor; frost while it is dormant is expected. Before this, winter wheat at Hays lost 0.7 of the frost factor for 101 frost days.

### 10.7 Re-run of the real farms (12 Nov 2026, real crops.json and rotations.json, wallet unfunded, SoilGrids down for the whole run, so no soil anywhere)

| Farm | Before (review / earlier run) | After |
|---|---|---|
| Ludhiana, irrigation unknown | Field pea 60.8, Cassava 60.5, Onion 59.4 | Cassava 58.3, Field pea 57.1, Onion 55.8 (dry-season rain-fed bias, see 9) |
| Ludhiana, irrigated | Field pea 99.5, Onion 95.7, Barley 91.0 | Field pea 93.3, Onion 90.0, Potato 86.9; then carrot, berseem, lentil, mustard, sunflower (wheat 9th: its ECOCROP optimum of 15-23 C is warmer than a Punjab January) |
| Ames, Iowa, 12 Nov | nothing (too cold) | nothing: all 36 seasonal crops rejected, mostly "too cold to establish now"; earliest viable sowing about 12 Mar 2027 |
| Hays, Kansas, rain-fed, after sorghum, 12 Nov | Berseem 56.6, Barley 44.2, Wheat 34.3 (review) | nothing: all rejected (too cold to establish, too late to establish before winter); earliest viable sowing about 12 Mar 2027 |
| Hays, 1 Oct 2027 | (not tested) | Barley about 41 and Wheat about 32 (rain-fed, dry: 334 mm water against 750 mm optimal). Berseem, field pea, onion and alfalfa are winter-killed; oats are rejected for rain |
| Nakuru, Kenya | Pigeon pea 83.9, Cassava 75.5, Lentil 70.2 | Berseem 91.0, Pigeon pea 81.3, Potato 72.7 |
| Sorriso, MT, rain-fed, after soybean | Maize 100, Pearl millet 100, Sorghum 100; soybean 18th | Maize 98.7, Pearl millet 97.6, Okra 97.2; soybean 84.8 after the legume-after-legume rule (-12); soybean is the top intercrop for maize (92.4) |
| Sorriso, after maize | (not tested) | Okra 95.4, Chili 95.0, Soybean 94.9, Pigeon pea 94.7, Groundnut 94.5, reported as "the same within the model's precision" |
| Pacific 0,-140 | Cassava 62.7 | "Not farmland ..." refusal |
| Flevoland polder (-5 m) | (not tested) | Barley 67.8, Oats 58.2, Wheat 54.6: not refused |
| Barisal delta (5 m) | (not tested) | Ginger 88.7, Cassava 87.0, Turmeric 81.8: not refused (irrigation unknown, see below) |

Plans now take about 20 s while SoilGrids is down (the deadline), against 4-8 minutes before.

Calendar check:
- Kansas winter wheat is sown in September-October: the engine passes wheat and barley for 1 October and refuses mid-November ("too late to establish before winter").
- Mato Grosso soybean is sown September-December: soybean scores 94.9 after maize, level with the leaders. After soybean, the rotation rule puts maize first, which matches the soy then maize practice.
- Punjab rabi crops are sown October-December: the irrigated Ludhiana list is all rabi crops.
- Nakuru's main sowing is the March-May long rains: in November the engine leads with a forage legume and dry-season-tolerant crops.

What the engine still gets wrong, or cannot know:
- With irrigation unknown, Ludhiana and Barisal (the start of the dry rabi season) rank long-cycle crops that collect next year's monsoon rain (cassava, ginger, turmeric). The farm's irrigation flag fixes it (irrigated Ludhiana is sensible).
- Nakuru's top crop is berseem, a fodder legume. Its derived 180-day cycle (the midpoint of 90-270) keeps it in the cool highland optimum, which is defensible for fodder but is not the farmer's usual cash crop.
- Sorriso season rain from the Open-Meteo archive (about 600 mm over Nov-Feb in 92 days) looks low next to local records of 200-300 mm a month.

## 11. Fixes after independent review 2 (docs/review/rubric-score-2.md)

This section supersedes the parts of 10.2 it names.

### 11.1 The ranking regression (N1: Ames late April ranked Berseem, Potato, Onion; maize 58, soybean 67)

The cause was found by printing the factor breakdown on real Ames normals for a 25 April 2027 start. Three round-1 choices combined:
1. **Cycle floor.** Round 1 floored each cycle at the midpoint of its range, which gave berseem (range 90-270 days) a 180-day cycle. Rain over 180 days (about 567 mm) sat in the middle of berseem's 450-900 mm optimum: water score 0.95. Maize and soybean collect about 480 mm over their 128-133 days, below their ECOCROP optimum minimum of 600 mm: water 0.52 and 0.38. Those ECOCROP figures are for the crop's full (longest) season.
2. **Worst-month penalty.** The worst-30-day-spell term (half of the temperature fit) included the planting month. Early May at Ames averages 15.9 C, below the maize (18 C) and soybean (20 C) optimum minimum, so both were marked down for being sown into cool soil, which is normal practice.
3. **Stacked rotation rules.** Two rotation rules matched maize after maize (cereal-after-cereal -8 and maize-after-maize -8), giving -16 for one effect.

The centred scoring itself contributed less than these three: berseem's and the cool-season crops' ranges simply contain an Iowa summer.

Fixes:
- **Cycle floor removed.** Cycles are degree-day driven again, clamped to [cycle_days_min, cycle_days_max]. Instead, `waterNeed()` scales the rain ranges by cycle / cycle_days_max (at least 0.5): a cycle that ends sooner transpires for fewer days. This keeps the round-1 Sorriso fix (soybean's short tropical cycle no longer looks under-watered) without giving fast crops half a year of rain.
- **Worst-month term changed.** The worst-30-day-spell term now skips the first 30 days (establishment, already judged by the establishment rule) and weighs 0.25 instead of 0.5 (`WORST_MONTH_WEIGHT`).
- **Broad plateau.** `centred()` now scores 1 across the middle 60% of the optimal range (`OPT_PLATEAU_SHARE`) and 0.9 at its edges (`OPT_EDGE_SCORE`). Where a crop's range midpoint sits matters only weakly.
- **Rotation rules nest.** Of the matching rules, the strongest bonus plus the strongest penalty count, not the sum.
- **New factor: season use (weight 0.12).** Where frost or cold ends the season (the 15-day mean frost probability reaches 0.3, or the 15-day mean temperature falls below 10 C), one main crop a year is grown. A crop needing less than 80% of the window's degree days above its own base leaves season, and yield, unused (score = share / 0.8, capped at 1). This is the reasoning behind full-season cultivars. Ames: maize 1.0, soybean 0.93, potato 0.77, chickpea 0.67, mustard about 0.6. It is not scored where the season is not bounded within a year (tropics, Punjab winter).
- **New factor: farm scale (weight 0.07, uses `Farm.area_ha`).** Vegetables and spices are labour- and market-heavy. They score 1 up to 5 ha, falling to 0.4 at 50 ha and above. Field crops always score 1.
- **Wet seasons and flood-tolerant crops.** A crop with high waterlogging tolerance (paddy rice) is no longer marked down for rain above its optimum. Crops with low or medium tolerance lose up to 60% or 30% of the water score when the season averages more than 5 mm a day (full effect at 11 mm a day). This is what puts rice first in the Mekong wet season (round 2: rice 90.5, outside the top 8).
- **Forage crops** (category `forage`: berseem, alfalfa) are main crops only when the plan is run with `fodder: true`. Otherwise they are offered as intermediary crops, and the report says so. The rule uses `CropRule.category`, not a crop name.
- **New weights:** temperature 0.24, water 0.21, season use 0.12, cycle 0.11, frost 0.08, farm scale 0.07, pH 0.06, texture 0.06, air 0.03, storm 0.02.

What I tried and dropped:
- A regional crop-calendar prior from the key-less FAO crop calendar API (`api-cropcalendar.apps.fao.org`). It has no data for the US, India or Vietnam, and its Brazil list has no maize, so it could not carry the test farms.
- A pure rotation fix. Maize after maize keeps -8, which is agronomically right; the fix was to stop double-counting it, not to remove it.

### 11.2 Crop-calendar regression tests

`test/fixtures/plan-normals/*.json` hold real 5-year Open-Meteo archive normals (540 days each, about 9 KB). `test/plan.test.ts` ranks the real `crops.json` and `rotations.json` the way the plan stage does (cover and forage excluded, unknown irrigation planned as rain-fed) and checks:

| Fixture | Calendar | Assertion | Top 3 now |
|---|---|---|---|
| Ames, 25 Apr, rain-fed, 50 ha | US corn belt: maize/soy sown late April-May | maize and soybean in top 3; after maize, soybean in top 3; after soybean, maize first | Sunflower 94.7, Soybean 93.5, Maize 93.3 (after maize: Potato, Sunflower, Soybean; after soybean: Maize 98) |
| Ludhiana, 12 Nov, irrigated, after rice | Punjab rabi sown Oct-Dec | a rabi staple in top 5; nothing tropical | Field pea, Onion, Potato (then carrot, lentil, mustard) |
| Can Tho, 1 Jul, rain-fed | Mekong summer-autumn rice | rice in top 3 | Rice 96.3, Ginger, Sugarcane |
| Sorriso, 15 Oct, rain-fed, 500 ha, after maize | MT soybean sown Sep-Dec | soybean in top 3 | Lentil, Mung bean, Soybean (all 95.6: reported as a tie) |
| Nakuru, 25 Mar, rain-fed, after maize | Rift Valley long rains, Mar-May | at least 3 highland crops in top 5, nothing lowland-tropical | Cabbage, Mustard, Onion (then lentil, potato) |

Known gaps in these results:
- **Nakuru.** The coordinator asked for maize and common bean in the top 5. That does not hold, and I did not force it: these normals give about 350 mm over March-July, under maize's ECOCROP absolute minimum of 400 mm (optimum 600), so maize's water score is near 0. Real Nakuru maize relies on about 450-500 mm in that window plus stored water, and the reanalysis rain at this cell looks low. The test asserts what the data supports: the county's lower-water highland crops lead.
- **Lentil and mung bean at Sorriso** are artefacts of ECOCROP ranges (lentil's optimum reaches 29 C). The engine has no humidity or disease-pressure term.

### 11.3 Inland water (N2: a plan for Lake Victoria)

Elevation cannot see lakes (Lake Victoria sits at 1,133 m). What I tested:
- **Nominatim reverse:** "Unable to geocode" for Lake Victoria and the Caspian, but "Michigan" for Lake Michigan.
- **Nominatim `layer=natural`:** nothing anywhere.
- **Overpass `is_in`:** timed out.
- **SoilGrids "no data" alone:** it also returns no data for the whole Ludhiana neighbourhood (urban mask), so it would refuse real farmland.

What works: Open-Meteo's forecast API, `current=soil_moisture_0_to_1cm`, is key-less and takes several points in one call. The weather models' land-sea mask gives **exactly 0** over water (Pacific, Lake Victoria, Lake Michigan, Caspian, North Pole) and above 0 on land, even in deserts (Sahara 0.01, Atacama 0.01). Polder 0.36, Barisal 0.12, Can Tho 0.41, Ludhiana 0.09.

New ask: `LAND_WATER_CHECK {location}`, quote-only. The fallback is `landWater()`, which reads soil moisture and elevation at the farm and four points 5 km around it. The plan refuses when all five soil-moisture values are exactly 0 (sea or a large lake), or, as before, when all five heights are 0 m or missing and no soil data came back. A farm on a lake shore with land within 5 km is not refused. Small lakes and reservoirs below the model grid (about 2-11 km) are not detected.

### 11.4 Rate limits and the normals cache (N5)

- `getJson` treats 429 as retryable. It honours `Retry-After` (up to 60 s) and otherwise backs off four times longer than for other errors.
- A 429 that outlasts the retries throws `RateLimitedError` ("rate-limited (429) by archive-api.open-meteo.com"). The plan then says "the free climate archive is rate-limiting requests right now; run the plan again in a minute or two", not "no data".
- Season normals are cached on disk (`data/cache/normals/`, or `CROPCYCLE_NORMALS_CACHE=<dir>`; `off` disables it) per archive URL, which encodes the point, start day, length and year set. Past windows never change, so the cache needs no expiry. Re-planning a farm, or planning many farms at the same point and start, costs no archive call.
- The cache is off under `node --test` unless a directory is named, so stubbed-fetch tests never read real data. The monitor stage, which also calls `seasonNormals`, gets the cache too.

### 11.5 Unknown irrigation at the start of a dry season (W10)

When the farm's irrigation is not known, the plan now ranks the main list as **rain-fed** (crops that need more rain than the season brings are rejected). It also ranks the same crops as irrigated, and when the two top-3 lists differ the summary opens with: "Irrigation is not recorded for this farm, and it changes the answer. If you cannot irrigate: A, B and C. If you can irrigate: X, Y and Z. The lists below are the rain-fed ones." The irrigated top 3 is also stored in `conditions.if_irrigated_top3`.

This replaces round 1's "unknown = rain-fed with a penalty". The rain-fed list for dry-season Punjab can still be led by a long-cycle crop whose cycle reaches next year's monsoon (cassava at Ludhiana). That is the honest rain-fed answer, and the summary now puts the irrigated rabi list next to it.

### 11.6 Real runs after the round-2 fixes (wallet unfunded, SoilGrids down, so no soil anywhere)

| Farm and start | Top 3 (main list) |
|---|---|
| Ames, 25 Apr 2027, rain-fed, after maize | Potato 96.0, Sunflower 94.8, Soybean 93.6 (maize is marked down 8 points for maize after maize) |
| Sorriso, 15 Oct 2027, rain-fed, after maize | Lentil, Mung bean, Soybean (all 95.6; summary: "score the same within the model's precision") |
| Sorriso, 12 Nov 2026, rain-fed, after soybean | Rice (upland) 98.5, Maize 98.2, Pearl millet 97.2 |
| Can Tho, 1 Jul 2027 | Rice 96.3, Ginger 94.0, Sugarcane 92.1 |
| Can Tho, 12 Nov 2026, irrigation unknown | rain-fed: Ginger, Sorghum, Sugarcane; summary adds "if you can irrigate: Rice, Soybean, Chickpea" |
| Nakuru, 25 Mar 2027 | Cabbage, Mustard, Onion (96.3 each; tie reported); if irrigated, Potato 97.8 |
| Ludhiana, 12 Nov 2026, irrigated | Field pea 95.3, Onion 93.9, Potato 92.5 |
| Ludhiana, irrigation unknown | rain-fed: Cassava 72.8, Lentil 66.9, Barley 63.7; summary adds "if you can irrigate: Field pea, Onion, Potato" |
| Hays, 1 Oct 2027 | Barley 54.1, Wheat 45.5 (the only crops that survive the winter) |
| Ames / Hays, 12 Nov 2026 | nothing ("too cold to establish now"), earliest sowing about 12 Mar 2027 |
| Lake Victoria; Pacific 0,-140 | "Not farmland: the weather models treat ... as water" |
| Flevoland polder; Barisal delta | planned normally (Barley / Ginger first) |

Plans took 3-35 s. Re-runs at the same point reused the cached normals.

## 12. Fixes after the round-4 review (scoring/reports/2026-11-30-cropcycle, R4-04)

The scorer ran two real seasons. Rosario, Santa Fe (-32.95, -60.65), 400 ha, after maize, irrigation not set, sowing 1 Dec: Chickpea, Sunflower, Sesame, Soybean, Potato, Sweet potato. Kano (12.0, 8.52), 5 ha, after sorghum, sowing 10 Jun: an 8-way tie at about 96 with Lentil among them. Both are wrong for the place. Chickpea and lentil are cool-season pulses there: winter crops in the Argentine north-west, dry-season or highland crops in Nigeria. Potato in the Pampas is grown under irrigation. Two changes, without the regional prior (still an open owner decision, see STATUS.md section 13):

- **Chickpea and lentil: `temp_opt_max` 29 -> 25 C** in `src/data/crops.json`. The ECOCROP (Recocrop) optimum of 15-29 C let both score a full temperature fit in seasons whose daily means sit at 25-28 C, which is where they lose pods to heat. 25 C is a calibration against the crop calendars above and in section 11.2, not a value taken from a new source: both crops' main seasons (South Asian rabi, Mediterranean and Argentine winter, Canadian prairie summer) have means below it. 26 C was tried first and left chickpea fifth at Rosario (mean 25 C sits inside a 15-26 C optimum).
- **Large rain-fed farms: -15 points for potato and horticultural crops** (`LARGE_RAINFED_HA` 200, `LARGE_RAINFED_HORT_POINTS`, `LARGE_RAINFED_EXTRA_CROPS` in `src/engine/cropScore.ts`). This is round 3's N2. At field scale these crops are irrigated, because a dry spell costs yield and tuber or bulb quality on a crop that is too costly to risk on rain alone. The farm-scale factor (section 11.1) already marks vegetables down above 50 ha, but its weight of 0.07 moves a score by at most 4 points, and potato (category `root_tuber`) was not covered. The penalty applies when irrigation is false, which includes "not set" in a plan, because unknown irrigation is planned as rain-fed (section 11.5). The irrigated alternative in the summary is not affected.

Result on the saved normals (`test/fixtures/plan-normals/rosario-dec01.json`, `kano-jun10.json`, 5-year Open-Meteo archive averages 2020-2024, fetched 2026-12-01):

| Farm and start | Top 5 before | Top 5 after |
|---|---|---|
| Rosario, 1 Dec, rain-fed, 400 ha, after maize | Chickpea 96.3, Sunflower 96.3, Sesame 96.1, Soybean 95.6, Potato 95.3 | Sunflower 96.3, Sesame 96.1, Soybean 95.6, Sweet potato 94.7, Mustard 94.5 (Chickpea 6th, 93.9) |
| Kano, 10 Jun, rain-fed, 5 ha, after sorghum | Okra, Pigeon pea, Sesame, Cowpea, Soybean (96.3 each); Lentil 6th, 96.1 | Okra, Pigeon pea, Sesame, Cowpea, Soybean (96.3 each); no lentil or chickpea in the top 10 |

Tests: `test/plan.test.ts`, "calendar: Rosario, 1 December ...", "calendar: Kano, 10 June ...", and "large rain-fed farm: ...". Still wrong, and left for the regional prior: mustard in a Pampas summer, sweet potato on 400 ha, and maize and sorghum absent from Kano's top 8.


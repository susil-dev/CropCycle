# Monitor stage: decisions, probes, limits

Owner files: `src/stages/monitor.ts`, `src/engine/gdd.ts`, `src/engine/alerts.ts`, `src/vision/*.ts`,
`src/fallback/current.ts`, `src/fallback/air.ts`, `test/monitor.test.ts`, `test/fixtures/photos/*`,
`scripts/try-monitor.ts`, `scripts/fetch-model.ts`.

## 1. The daily job (`runDaily`)

### Order of the asks

1. `WEATHER_DAILY_DETAIL` (no such Telegraph intent; `quoteOnly`): one Open-Meteo forecast call for today's
   max/min, rain, mean humidity, wind, gusts, weather code and the 3-day outlook. It goes first because it is
   (a) the free fallback for the three weather intents, and (b) the reference the sanity checks compare
   Telegraph answers against. The other fallbacks map from this same answer instead of calling Open-Meteo again.
   Its quote fails with `no_input_schema` (the node says the same for unknown intents); the ledger shows that.
2. In parallel, through `buy()`:

| Intent | Params sent | `need` | Sanity check | Fallback |
|---|---|---|---|---|
| `WEATHER_CHECK_TEMPERATURE` | `{location: "lat,lon"}` | `temperature_c` | -60..60 C and within **8 C** of Open-Meteo's current value | Open-Meteo `current.temperature_2m` |
| `WEATHER_FORECAST_GENERAL` | `{location: farm.location, window_hours: 24}` | `temp_max_c`, `temp_min_c` | max >= min; each -60..60 and within 8 C of Open-Meteo's daily value | Open-Meteo daily |
| `STORM_ALERT_GENERAL` | `{location, window_hours: 72}` | `risk_score`, `risk_level` | score in 0..1, level in LOW/MODERATE/HIGH/SEVERE | derived score (below) |
| `AIR_QUALITY_INDEX_GENERAL` | sent as `query` "What is the current air quality index (US AQI), PM2.5 and ozone in <place>?"; ledger/cache params `{location}` | `aqi` | 0..500 | Open-Meteo air quality (`aqi` = `us_aqi`, `pm2_5`, `pm10`, `ozone`) |
| `NEWS_SEARCH_GENERAL` | `{query}` (only with a crop in the ground, at most every 72 h) | `answer` | none | GDELT DOC 2.0 article list |
| `WEATHER_HISTORY_DAILY` (no such intent; `quoteOnly`) | `{location, start_date, end_date}` | `days` | none | Open-Meteo archive + forecast `past_days` |

- **Why 8 C:** two good sources for the same place and hour rarely differ by more than 3-4 C. 8 C leaves room
  for station-vs-grid and timing differences but catches the failures seen on beta nodes: the wrong place
  (same-name city), Fahrenheit, or a stale value. The temperature intent is deterministic, so an answer that
  far off is wrong, not a different opinion. The same limit is applied to the forecast (judgment) intent's
  max/min; it has not been tuned on real paid answers yet because the wallet is unfunded.
- **Why "lat,lon" for the temperature check:** the schema accepts it and it removes place-name ambiguity.
  The forecast and storm schemas say "City or place name", so they get `farm.location`.
- **`maxAgeHours`:** hours since the farm's local midnight for the weather/air/storm intents (a paid answer is
  reused for the rest of the same day, not from yesterday); 72 for pest news. Only paid, trusted answers are
  cached by `buy()`; fallbacks are fetched again on a second run (they are free), so second-run values can
  differ slightly from the first if Open-Meteo updated in between. The row and alerts still do not duplicate.
- **Farm-local date:** `round(lon / 15)` hours from UTC. Deterministic and needs no time-zone database;
  wrong by up to ~1 h near the edges of real zones (India is +5:30, this gives +5). Only matters within an
  hour of midnight. Exported as `farmLocalDate(farm, now?)`: it is exactly the date `runDaily` logs under,
  so the server's "has today run?" check must use it rather than a UTC date (otherwise farms west of
  Greenwich re-run for the first hours of every UTC day).
- **Sowing date checks:** a `sown_on` that is not a real calendar date (`2026-02-30`) or is after the
  farm-local today is never tracked; the report says why. The CLI and API also reject such dates now
  (`src/dates.ts`), this is the second line of defence for old rows.
- **Where each value came from:** `report.weather.sources`, `report.storm.source`, `report.air.source` name
  the Telegraph miner or the fallback; every `Bought` is in `evidence`. A value from an untrusted answer is
  never used; it becomes `null` with a note in `report.notes`.

### Storm fallback formula (`fallback/current.ts: stormFromDaily`)

Over the 3 forecast days: `score = max(gust, rain, thunder)` where
- gust = clamp((peak gust km/h - 40) / 60): 40 km/h = 0, 70 km/h (gale) = 0.5, 100 km/h = 1;
- rain = clamp((total mm - 20) / 80): 20 mm = 0, 60 mm = 0.5, 100 mm = 1;
- thunder = 0.5 for WMO code 95 (thunderstorm), 0.8 for 96/99 (with hail).

Level: < 0.25 LOW, < 0.5 MODERATE, < 0.75 HIGH, else SEVERE (same grades as the intent).
Max rather than a weighted sum because one bad factor is enough to hurt a crop (hail on a calm day).
The components are kept in `report.storm.components` so the score can be checked by hand.

### Weather log

`weather_log` gets one row per farm and local date, written with `INSERT ... ON CONFLICT DO UPDATE`
(idempotent: the second run the same day replaces the row). `gdd` is the day's degree days for the current
crop. Backfilled days (since sowing, not logged yet) are written with `raw.source = "backfill"` and never
overwrite a day that already has temperatures, so a later run does not backfill again.

## 2. Crop stage by growing degree days (`engine/gdd.ts`)

- **Method:** the standard averaging method with an upper cutoff (McMaster & Wilhelm 1997, method 1):
  `GDD = max(0, (min(Tmax, cap) + min(Tmin, cap)) / 2 - base)`, base = the crop's `gdd_base_c`.
- **Upper cutoff:** 30 C by default (the classic 86 F maize/sorghum cutoff, also used for wheat and most
  field crops); 32 C cotton, 35 C rice. Table `GDD_UPPER_C`. Simple and standard; no lower-threshold
  "modified" variant (Tmin is not raised to the base) because the crop rules give a single base temperature.
- **Accumulation:** from `sown_on` to today, using `weather_log` temperatures; missing days are backfilled
  from Open-Meteo (archive for days older than 6 days, forecast `past_days` for the last week, because the
  archive lags about 5 days). Days that still have no temperatures count as zero, and the report says how
  many of the expected days were used. Sowings older than 400 days are counted from the last 400 days.
- **Why thermal time alone was wrong (review defect W1):** wheat sown 20 Oct at Ludhiana was reported at
  "Stem elongation" on day 23 with harvest in mid-February; the real crop is tillering then and is cut in
  April. Two causes: wheat development before heading is slowed by short days (long-day plant), and the
  rule data's 1800 degree-day total is a textbook (spring-wheat) value. `crops.json` is not mine, so the
  fix is in the engine:
  1. **Day-length correction (long-day crops, before flowering):** daily degree days x the CERES-Wheat
     photoperiod factor `f = 1 - 0.002 x P1D x (20 - DL)^2`, clamped 0.3-1 (Ritchie 1991). DL = day length
     from latitude and date (CBM model, Forsythe et al. 1995). The correction stops at the first stage whose
     name says heading/flowering/silking. Crops treated as long-day and their P1D are in `PHOTOPERIOD`:
     wheat 3, barley 3, oats 3, mustard 2.5, lentil/chickpea/field pea 2. Wheat's P1D (CERES scale 1-5) was
     chosen inside the published range by checking Ludhiana: 2.5 gives harvest 19 Mar, 3 gives 2 Apr, 3.5
     gives 18 Apr on the 2025-26 observed weather; the real window is early to mid April. The others have
     not been checked against a calendar. Vernalisation is not modelled (Indo-Gangetic wheats are spring
     types; a true winter wheat in Kansas would need it).
  2. **Calendar bounds from the crop's own cycle range:** a stage cannot start before
     `gdd_fraction x cycle_days_min` days after sowing (`boundedStage`), maturity is not projected before
     `cycle_days_min` days, and a projection beyond `cycle_days_max` is kept but flagged. The report says
     when a bound decided the answer (`stage_bound`, `est_harvest_basis` "climate_normals, held to the
     crop's minimum cycle of N days" / "... beyond the crop's maximum cycle ...").
- **Stage:** each stage's `gdd_fraction` is where it starts; the current stage is the last one whose start
  is <= development units / `gdd_to_maturity`, then the calendar bound. `gdd_accumulated` stays the plain
  degree days; `development_units` is the corrected total.
- **Harvest estimate:** walks the 5-year climate normals day by day from tomorrow with the same model
  (`projectMaturity`), then the calendar bounds (basis `climate_normals`). Only if normals are unavailable:
  remaining GDD / recent 14-day pace (`recent_14d`), or season mean (`season_avg`), or no date (`none`).
- **Coverage:** if fewer than 80 % of the days since sowing have weather (e.g. the backfill failed), the
  stage is labelled "(unreliable: N % of days have weather)", no harvest date is given, and a note starting
  "UNRELIABLE" says why. Missing days otherwise count as zero and the note gives the count.
- **Crop-calendar check** (observed Open-Meteo weather of the last full season, simulated day by day;
  scratch script, not committed):

| Farm, sowing | Published calendar | Before (degree days only) | After |
|---|---|---|---|
| Ludhiana wheat, 20 Oct 2025 | tillering at ~day 23; heading mid/late Feb; harvest early-mid Apr | day 23 "Stem elongation"; heading 9 Dec; maturity 8 Feb | day 23 "Tillering"; heading 24 Feb; maturity 2 Apr |
| Ames, Iowa maize, 1 May 2025 | silking mid/late Jul; maturity late Sep | silking 14 Jul; maturity 15 Sep | unchanged (maize is not treated as photoperiod-sensitive) |
| Sorriso soybean, 15 Oct 2025 | harvest Jan-Feb | maturity 12 Jan (day 89) | unchanged |
| Nakuru maize, 1 Apr 2025 | harvest Aug-Oct | maturity 12 Sep (day 164) | unchanged |

  Live `runDaily` on 2026-11-12: Ludhiana wheat sown 2026-10-20 now reports day 23, "Tillering", harvest
  2027-04-08 (climate normals); before it said "Stem elongation", harvest 2027-02-14. Sorriso soybean sown
  2026-10-15: "Vegetative growth", harvest 2027-01-12.

## 3. Alerts (`engine/alerts.ts`)

All thresholds are in the exported `THRESHOLDS` table, each with its reason in a comment. Summary:

| Kind | Rule | Level |
|---|---|---|
| storm | risk level MODERATE / HIGH / SEVERE | watch / warning / severe |
| frost | min of today's minimum and the 72 h minimum <= 2 C / <= 0 C (2 m air; leaves run 1-3 C colder on clear nights). Frost-tolerant crops: 4 C lower | watch / warning |
| heat | day MEAN > crop `temp_abs_max` | warning |
| heat | Tmax > 40 C / > 35 C (pollen sterility in maize, rice, wheat starts around 32-35 C) | warning / watch |
| rain | today's rain >= watch/warning mm by waterlogging tolerance: low 30/50, medium 50/100, high 100/150; or the 72 h storm total >= twice those | watch / warning |
| dry | consecutive logged days with < 1 mm: low drought tolerance 10/20 days, medium 20/30, high never; no alert when the farm is recorded as irrigated. A gap in the log ends the run (no claim without data) | watch / warning |
| air | US AQI > 150 / > 200; ozone-sensitive (high) crops: AQI > 100, or ozone >= 100 ug/m3 (~50 ppb, above the 40 ppb AOT40 crop-damage level) | warning / severe / watch |
| disease | for each disease rule of the crop: >= 2 of the last 3 logged days match `favoured_by` | watch |
| pest | trusted pest-news answer names one of the crop's `key_pests` | watch |
| harvest | accumulated GDD >= 90 % of `gdd_to_maturity`: suggests running the sell stage | info |

- **Heat, deviation from the task text:** the task said "max temp above the crop's absolute max". The crop
  rules' `temp_abs_max` is an FAO ECOCROP limit on the **mean** growing-season temperature (see `types.ts`),
  so comparing a daily high with it raised a false heat warning for wheat at 29 C in Ludhiana (wheat's
  ECOCROP absolute max is 27 C). The rule compares the day's mean with it instead; the 35/40 C lines use Tmax.
- **Disease weather matching** (per day, using the logged daily values): temperature conditions use the
  daily mean; `humid` = mean RH >= 80 %; `wet_leaves` = rain >= 1 mm or mean RH >= 90 %; `dry` = rain < 1 mm
  and mean RH < 50 %. Missing data never counts as a match. A rule with no conditions never fires. The alert
  names the disease, the matched conditions, the first symptom to scout for and the first cultural remedy.
  Daily means are coarse: real infection models (e.g. late-blight Smith periods) need hourly leaf wetness.
- **Pest news hit:** only a trusted answer is used. A key pest counts only when it is mentioned and not
  negated, with the same negation handling as caption matching (section 5): "no reports of whitefly this
  season" and "whitefly is not present" are not hits; "no damage yet, but a whitefly outbreak was confirmed"
  is. A `result_count` of 0 is never a hit.
- **De-duplication:** an alert's key is kind + level + the message text before the first colon (the subject,
  e.g. "Late blight weather"). Numbers after the colon may change between two runs on the same day, so they
  are not part of the key. An alert is stored with `addAlert()` only if no alert with the same key exists for
  the farm within the farm-local day. A rise in level (watch to warning) is a new alert. The report itself
  always lists all of the day's alerts. Each stored alert carries the `ask_id` of the ledger row behind it.

## 4. Probes: what the node accepts (2026-11-12, free quotes on `http://13.237.89.59:7148`)

### AIR_QUALITY_INDEX_GENERAL (deterministic, 21 miners, no request or response schema)

| Body sent to `POST /engine/v1/ask` | Reply |
|---|---|
| `{"intent":"AIR_QUALITY_INDEX_GENERAL","params":{}}` | 400 `invalid request body`: "query is required: intent AIR_QUALITY_INDEX_GENERAL has no input schema" |
| `... "params":{"location":"Ludhiana, India"}` | 400 `no_input_schema`: "params cannot be checked; send it as a free-form query" |
| `... "params":{"city":"Ludhiana"}`, `{"lat":30.9,"lon":75.85}`, `{"location":"30.90,75.85"}`, `{"foo":"bar"}` | same 400 `no_input_schema` |
| `{"intent":"AIR_QUALITY_INDEX_GENERAL","query":"Air quality index in Ludhiana, India"}` | **402, quoted $0.01** |
| `{"intent":..., "query":..., "params":{"location":...}}` | 400 `no_input_schema` |
| `{"query":"What is the air quality index in Ludhiana, India right now?"}` (no intent) | 402, $0.01 (the quote does not say which intent it routes to) |

So the only accepted form is `{intent, query}` with **no** `params`. `buy()` now has a `query` option
(gateway change made during this work); runDaily uses it with the same question and params as the plan
stage (so both share the cache), `need: ["aqi"]` and a 0-500 sanity check. The answer has no response
format, so every answer is raw (`result_shape: "raw"`, no field_status). Until 2026-12-01 that meant no
paid AQI answer could be trusted: in the 2026-11-14 paid run, rows 107 and 152 held AQI 158 and 50, the
same values the Open-Meteo fallback returned a second later (rows 109 and 153), and both were discarded.
Since R4-02 (round-4 review) `buy()` takes a `raw` reader: `rawAqi` (in `src/gateway.ts`) uses a numeric
`aqi` field, or the "AQI of about N" phrase in the answer text; an explicit `aqi: null` is refused. The
value then goes through the same 0-500 check and is recorded with field_status `aqi: "ok-raw"`. Tests:
`test/telegraph.test.ts` ("a raw air-quality answer ..."). The miners are mostly
single-city Open-Meteo/PM2.5 feeds (Delhi, NYC, Paris, Tokyo...), plus "MetricWire" (EPA AQI from
Sensor.Community) and general oracles; the leaderboard top is `aq-metar` (METAR visibility proxy).
Conclusion: the Open-Meteo CAMS value is the honest source for an Indian farm today.

### IMAGE_CAPTIONING_GENERAL (judgment, 15 miners, no schema)

| Body | Reply |
|---|---|
| `params: {"image_url": ...}`, `{"url": ...}`, `{"image": ...}` | 400 `no_input_schema` (all three) |
| `{"intent":"IMAGE_CAPTIONING_GENERAL","query":"Describe the plant disease in this image: https://..."}` | **402, $0.01** |
| `{"query":"Describe the plant disease in this image: https://..."}` | 402, $0.01 (routing target not revealed by a quote) |
| Direct to miner 7446 (VisionWire): `{"intent":..., "query":...}` | 402 (accepted); `{"image_url": ...}` alone: 400 `invalid request body` |

Only one miner is a real vision model: **VisionWire Image Captioning** (id 7446, MiniMax multimodal model,
"send the image URL or the whole question"). Others are unrelated feeds (USGS, NASA EPIC/GIBS, archive.org,
Crossref, Zenodo) or general oracles; "Verified Published Image Captions" only returns published captions of
Wikimedia/NASA images. The intent is not on the leaderboard. Implemented as `vision/telegraph.ts`: only for
https URLs, asked with `buy()`'s `query` option (params `{image_url, crop}` are the ledger/cache key), the
caption is matched to the rule DB by the keyword scorer, and it is only used when `buy()` marks it trusted
(no `need` is possible without a response format; the sanity check requires at least some caption text).
While the wallet is unfunded the ask is quoted (free) and the chain moves on. **Not exercised paid.**

### Other intents checked for images

- `SATELLITE_IMAGERY_ANALYSIS_GENERAL` (`{location, question}`, quoted $0.01): area imagery questions,
  returns text findings, not a photo diagnosis. Not used here (the plan stage may use it for land/soil).
- `CONTENT_EXTRACTION_GENERAL` (`{content, fields}`, quoted $0.01 with an image URL as `content`): built
  for pages/documents; nothing says a miner reads images. Not used.
- `IMAGE_VERIFICATION_GENERAL` (`{image_url}`), `DEEPFAKE_DETECTION_GENERAL` (`{media_url}`),
  `MEDIA_AUTHENTICITY_CHECK_GENERAL`, `MEDIA_FORENSIC_VERIFY_GENERAL`: take image URLs but answer
  "is it manipulated", not "what is on it". Not useful for diagnosis.

### Weather intents (live schemas)

- `WEATHER_CHECK_TEMPERATURE`: response field `temperature_c` (on-chain name `temp_c`), 31 miners, ranked.
- `WEATHER_FORECAST_GENERAL`: fields `location, when, temp_max_c, temp_min_c, precipitation_probability_pct,
  condition`. **No rain amount, humidity or wind**, so those always come from Open-Meteo. Not ranked.
- `STORM_ALERT_GENERAL`: `location, risk_score, risk_level, peak_gust_kmh, precipitation_mm, window`. Not ranked.
- `NEWS_SEARCH_GENERAL`: `answer, result_count, sources, brief`.

## 5. Crop photo analysis (`analyzePhoto`, `src/vision/`)

Provider chain (common interface in `vision/types.ts`), first **confident** reading wins:
1. `telegraph:IMAGE_CAPTIONING_GENERAL` (https URLs only; see probes).
2. `local:plantvillage-mnv3l` (offline classifier, below).
3. `claude` (only with a real `sk-ant-` key; **untested**, no key was available). Plain `fetch` to the
   Messages API, model `claude-opus-5-5`, image as base64, structured JSON output
   (`output_config.format` json_schema `{crop, growth_stage, healthy, diagnoses[{label, confidence}]}`),
   effort `low`, and the server-side refusal fallback (`fallbacks: "default"`, beta header
   `server-side-fallback-2026-07-01`). Wrapped in `buy("PLANT_PHOTO_DIAGNOSIS", {image_sha256, crop_hint},
   {quoteOnly})` so it lands in the ledger; the image and the key are never in params.
4. `manual`: `healthy: null`, no diagnosis, and a note listing the crop's disease rules with their symptoms
   so the farmer can self-check. Also used when the image cannot be read.

An uncertain reading (below threshold) is kept and reported if nothing confident follows; it never gets
remedies or an alert. A failing provider (error, 402, timeout) is noted and the next is tried.

- **Rule matching:** PlantVillage labels map to `DiseaseRule`s through `classifier_labels` (case-insensitive),
  preferring the farm's crop. Free text (captions, Claude labels) goes through `scoreText`: disease name 0.5,
  a classifier label's condition 0.3, pathogen genus 0.3, each symptom with >= half its keywords present
  0.1 (max 0.3), crop named 0.1 (only alongside another hit), capped at 1. It is a match strength, not a
  probability.
- **Negation and hedging (review defect W4):** "The leaf looks healthy, with no signs of tomato late
  blight" used to give a confident late-blight diagnosis with fungicide advice. Now the text is split into
  clauses (sentence ends and but/however/although/whereas/except); after a negation cue (no, not, without,
  none, nor, free of, X-free, absence/absent, lack, unlikely, rule(d) out, isn't/doesn't...) every word to
  the end of the clause has weight 0; after a hedge cue (possibly, may, might, could, perhaps, suspected,
  probably...) weight 0.5. A trailing cue ("late blight is not present / was ruled out / is unlikely")
  negates the words before it. Each term counts at its weight. "Healthy" is accepted only if asserted
  (not "not healthy"/"unhealthy") and no disease or damage word is asserted anywhere in the text.
- **Caption bar and chemical remedies:** a reading from a caption (keyword matching) needs a score of 0.8
  (`CAPTION_CONFIDENCE_MIN`: the name plus the pathogen or symptoms), not 0.5. Chemical remedies are never
  attached to a caption-based diagnosis, nor to any free-text answer below 0.8 (Claude); the report keeps
  the cultural and biological ones and says why the chemical ones were withheld.
- **Self-check list:** with no crop known, the manual fallback no longer lists unrelated rules (it used to
  print the first 12 tomato/potato rules); it asks which crop the photo shows.
- **Confidence threshold 0.5** (`CONFIDENCE_MIN`): the top class must outweigh all other classes together.
  Below it: "uncertain", top 3 candidates, no remedy. See measured results below for how it behaves.
- **Known crop:** probabilities are restricted to that crop's classes and renormalised (the report says what
  share of the model's weight that was). If under 20 % (`CROP_MASS_MIN`), the photo probably is not that
  crop: reported as uncertain with a note. If the model does not cover the crop at all (e.g. wheat, rice,
  cotton), no label is forced: status "not covered", the top guesses are listed for reference only, and the
  chain moves on (to Claude, or the manual self-check).
- **Growth stage:** from the latest daily report's degree-day tracker when the photo is of the crop in the
  ground, stated as "from degree days, not from the photo". A vision provider's own estimate goes in notes.
- **Disease alert:** a confident, diseased diagnosis raises a `disease` alert (warning if the rule's severity
  is high, else watch), de-duplicated per day like the daily alerts.
- The photo itself is the farmer's input, not bought data, so it is loaded directly (10 MB limit, https only
  for URLs); only its SHA-256 goes into ledger params.

### The local classifier

**What I wanted and why I could not:** the recommended route was a ready ONNX export on the Hugging Face hub
via transformers.js. From this machine, `huggingface.co` sits behind a TLS-intercepting corporate proxy
(certificate issued by "prisma-access-forward-trust", not in the trust store); Node gets
`SELF_SIGNED_CERT_IN_CHAIN` and `hf-mirror.com` times out. Turning off TLS verification was not acceptable, so
no Hugging Face model could be downloaded or checked. GitHub, PyPI, npm and download.pytorch.org work.

**Searched on GitHub instead:** repositories with ready PlantVillage ONNX files exist but either have no
licence (e.g. a SqueezeNet 1.1 ONNX, 3 MB, no LICENSE file: all rights reserved by default) or no model file
committed. I did not use an unlicensed model.

**What I built (reproducible):** `scripts/fetch-model.ts` builds the model from public parts:
- backbone: torchvision MobileNetV3-Large, ImageNet weights `IMAGENET1K_V2` (BSD-3-Clause), frozen;
- head: one linear layer 1280 -> 38 classes, trained with AdamW on the backbone's penultimate features;
- data: PlantVillage colour images from `github.com/spMohanty/PlantVillage-Dataset` (54,305 images, 14 crops,
  38 classes). The repository has no LICENSE file; its Hugging Face loader script declares "CC BY-SA 3.0"
  ("Assuming generic open license, verify if possible"); the paper (Mohanty et al. 2016, Frontiers in Plant
  Science) is CC BY. Treat the derived model as CC BY-SA 3.0 and credit Hughes & Salathe 2015 / Mohanty et al. 2016.
- split **by leaf** using `leaf_grouping/leaf-map.json` (several photos per leaf exist; a random image split
  leaks), 15 % of leaves held out; up to 300 training images per class (each also used flipped), up to 100
  held-out images per class; the six fixture photos are explicitly excluded from training.
- export: one ONNX file (opset 17), input `[N,3,224,224]` ImageNet-normalised RGB, output `probs` [N,38];
  `labels.json` and `model_card.json` (training details and held-out accuracy) next to it in
  `models/plantvillage-mnv3l/` (git-ignored).
- run in Node with `onnxruntime-node`; `sharp` reproduces the preprocessing (EXIF rotation, shorter side to
  256, centre crop 224, normalise).
- Build: `npx tsx scripts/fetch-model.ts` (needs python3 3.10+, git, ~2.5 GB temporary disk, about 1 hour
  on a 12-core CPU). Or set `CROPCYCLE_MODEL_BASE_URL` to a mirror holding the three files
  (optionally `CROPCYCLE_MODEL_SHA256`). The training script is embedded in `fetch-model.ts`.

**Measured results** (`models/plantvillage-mnv3l/model_card.json`, ONNX file 17 MB, built 2026-11-12):

- Held-out PlantVillage split (3,358 lab photos from leaves never seen in training): **top-1 96.5 %**.
  91.9 % of predictions reach the 0.5 threshold, and those are right 98.3 % of the time. Weakest classes:
  tomato early blight 82 %, tomato late blight 87 %, maize gray leaf spot 90 %, potato late blight 90 %.
- The six fixtures (held-out lab photos), via `scripts/try-monitor.ts`, no crop hint: **6/6 top-1 correct**.
  Five are confident (late blight 0.99, potato early blight 0.98, corn common rust 0.97, grape black rot
  0.95, healthy tomato 0.91) and got the rule's remedies attached; apple scab was right but at 0.44, so it
  is reported as "uncertain" with no remedy (as designed).
- **Field photos** (26 readable PlantDoc test images over the same six classes, not committed, measured
  locally): top-1 **3/26 (12 %)**. Without a crop hint 6 readings passed 0.5 and **all 6 were wrong**
  (e.g. tomato late blight read as grape black rot 0.71). With the true crop as the hint (restriction +
  renormalisation), 10 readings were "confident" and 4 of those were right; 3 of 5 healthy field tomato
  leaves were confidently called a disease after restriction (Septoria 0.52, leaf mould 0.73), and corn
  common rust was confidently called northern leaf blight / gray leaf spot. In short: on real field photos
  this model is not reliable, and the crop restriction inflates confidence. Every local report says which
  model produced it and that it is a lab-photo model; a farmer should treat a field-photo diagnosis as a
  prompt to scout, not as a verdict.

Hits and misses on the fixtures are in `scripts/try-monitor.ts` output; the field figures are from a
one-off scratch script over `github.com/pratikkayal/PlantDoc-Dataset/test/`.

**Limits (be honest with the farmer):** PlantVillage photos are single detached leaves on a plain background
under lab light. Field photos (whole plants, soil, several leaves, shadows) are much harder; published
PlantVillage models drop from ~99 % to roughly 30-50 % on field images (PlantDoc paper, Singh et al. 2020).
14 crops only: apple, blueberry, cherry, maize, grape, orange, peach, bell pepper, potato, raspberry, soybean,
squash, strawberry, tomato. Not wheat, rice, cotton, pulses or most of `crops.json`; for those the answer is
"not covered". 26 diseases only; anything else will be forced onto the nearest known class, which is why the
threshold, the crop restriction and the "uncertain" state exist. A frozen backbone + linear head is weaker
than a fine-tuned network; it was chosen because it trains on CPU (about 55 minutes here, mostly feature
extraction) and is easy to reproduce. Raising the threshold when a crop hint is used, or fine-tuning on
PlantDoc field photos, are the obvious next steps; neither was done.

### Test photos (`test/fixtures/photos/`)

Six PlantVillage colour images, each from a held-out leaf and excluded from training. Exact source URLs in
`test/fixtures/photos/SOURCES.json`; base URL
`https://raw.githubusercontent.com/spMohanty/PlantVillage-Dataset/master/raw/color/<class>/<file>`.
Licence: as the dataset (see above, CC BY-SA 3.0 as declared by the dataset's loader).

| Fixture | Class | File |
|---|---|---|
| tomato_late_blight.jpg | Tomato___Late_blight | 008ebb44-eb77-4843-b621-4b88b5df7d43___RS_Late.B 5188.JPG |
| potato_early_blight.jpg | Potato___Early_blight | 001187a0-57ab-4329-baff-e7246a9edeb0___RS_Early.B 8178.JPG |
| corn_common_rust.jpg | Corn_(maize)___Common_rust_ | RS_Rust 1567.JPG |
| apple_scab.jpg | Apple___Apple_scab | 029424b0-0ef5-491b-9ef5-069190d24d8f___FREC_Scab 3504.JPG |
| tomato_healthy.jpg | Tomato___healthy | 000146ff-92a4-4db6-90ad-8fce2ae4fddd___GH_HL Leaf 259.1.JPG |
| grape_black_rot.jpg | Grape___Black_rot | 02e135dd-a02e-40a5-a049-4b5fa978445c___FAM_B.Rot 3063.JPG |

PlantDoc field photos (github.com/pratikkayal/PlantDoc-Dataset, dataset licence CC BY 4.0, but the images
were collected from the web, so their individual rights are unclear) were used only for a local measurement
and are **not** committed.

## 6. Dependencies added

- `onnxruntime-node` (MIT): runs the ONNX classifier. Large (~560 MB installed, it ships CPU, CUDA and
  TensorRT providers for several platforms).
- `sharp` (Apache-2.0): decodes JPEG/PNG/WebP, EXIF rotation and resizing for the classifier.
No SDK for Claude (plain fetch). Python/torch are only needed to build the model, not to run the app.

## 7. Tried and abandoned

- Hugging Face models via transformers.js: blocked by the TLS-intercepting proxy (above).
- GDELT and Google News as the pest-news fallback: GDELT (`api.gdeltproject.org`) times out from this
  network and Google News RSS is behind the same proxy. GDELT is kept as the fallback (key-less, public) but
  could not be verified here; with no paid news, the pest check is "unavailable" and says so.

## 8. Requests for files I do not own

Done by the coordinator during this work (and used here): `buy()` option `query`; a billed-but-rejected
answer's cost now rides on the returned fallback `Bought` (the "funded" test checks $0.03 for three billed
answers, one rejected); `Farm.irrigated` (a farm recorded as irrigated gets no dry-spell alert; a rain-fed
one gets a protective-irrigation action).

Also done: `DailyReport.notes` and `crop_stage.est_harvest_basis / gdd_to_next_stage / gdd_method` in
`types.ts`; `src/dates.ts` and date validation in the CLI/API; the server should call `farmLocalDate()`.

Still open:
1. A reader for raw answers of `IMAGE_CAPTIONING_GENERAL`. (Done for `AIR_QUALITY_INDEX_GENERAL`: the
   `raw` option of `buy()` and `rawAqi`, 2026-12-01.)
2. `crops.json`: wheat's 1800 degree days (base 0) is a spring-wheat textbook value; with a regional value
   the photoperiod sensitivity would not have to carry the whole correction.

## 9. Limitations

- The wallet is unfunded: every paid path (Telegraph weather, storm, news, image caption) is implemented
  against the live schema and unit-tested with a fake client, but has not been exercised for real.
- The temperature agreement check needs Open-Meteo; if Open-Meteo is down, only the range check applies.
- Disease-weather rules use daily means, not hourly leaf wetness; expect both misses and false watches.
- Dry-spell counting relies on logged days. Farms with `irrigated` unset (most existing farms) still get
  dry-spell watches; the action says to check soil moisture first.
- Development model: degree days with a day-length factor for listed long-day crops and calendar bounds.
  Vernalisation is not modelled (true winter wheats), short-day responses are not modelled (soybean
  maturity group, rice, tropical maize), and only the four sites above were checked against calendars.
  Wheat's sensitivity was tuned on one site (Ludhiana); expect a few weeks' error elsewhere.
- Storm thresholds (review W7) are fixed worldwide: 40-100 km/h gusts, 20-100 mm over 72 h, thunder codes.
  In a tropical wet season (Mato Grosso in November), 30-40 mm days with thunder are normal and give HIGH
  warnings that are alert fatigue. A small, well-justified change was not available without climatology
  (scaling rain by the local 95th-percentile day would need the normals per day of year); left as a known
  limitation. The plan stage also uses a different per-day storm formula under the same intent name; the
  two should be unified.
- The local classifier is a lab-photo model (see above). The Claude provider is untested.

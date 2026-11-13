# WEATHER_CHECK_SOIL_MOISTURE

Status: simulated against the live Diamond (passes); not sent, the wallet holds no Sepolia ETH. Arguments: `WEATHER_CHECK_SOIL_MOISTURE.json`. Send with `npx tsx scripts/propose-intent.ts WEATHER_CHECK_SOIL_MOISTURE --send`.

## Purpose

The current volumetric soil moisture of the seed-zone layer (3 to 9 cm deep) at a named city, as a fraction of soil volume. It is the number behind irrigation, sowing and spraying decisions.

## Who else would use it

Irrigation controllers and farm-management apps, crop insurers (parametric drought triggers), wildfire and fuel-moisture models, construction and earthworks scheduling, landslide and flood-risk services, and any agent that has to decide "is the ground too wet or too dry to work today". Nothing in it is specific to CropCycle.

## Kind and prefix

`WEATHER_CHECK` is a deterministic prefix (kind 1), so this intent takes a spec and is scored by a comparator against truth sources. It sits next to `WEATHER_CHECK_TEMPERATURE`, which it is modelled on (same request shape: one `location`).

## Request

| param | type | meaning |
|---|---|---|
| `location` | string | City or place name, or latitude,longitude (inherited from the `WEATHER_CHECK` family) |

## Response

| field | type | unit | range | scored |
|---|---|---|---|---|
| `soil_moisture` | number | fraction (0-1), m3 of water per m3 of soil | 0 to 1 | yes |

## On-chain spec (the `spec` argument)

| field | value | why |
|---|---|---|
| `comparatorCode` | 1 (absolute difference) | moisture is a small fraction; a relative error would blow up for dry soil |
| `toleranceBps` | 40 | with `scale` 1000 this is 0.040 m3/m3; the score falls linearly to 0 at an error of 0.080 (reference rule: build-a-scoring-module.md). Weather models disagree by 0.02 to 0.06 on soil moisture, so a tighter tolerance would score noise |
| `scale` | 1000 | value x 1000, so 0.223 is compared as 223 |
| `questionKeys` | Des Moines, Nairobi, Ludhiana | three farming regions on three continents, as `WEATHER_CHECK_TEMPERATURE` uses London, Karachi, Tokyo |
| `questionTemplate` | What is the current volumetric soil moisture at 3 to 9 cm depth in {key}, as a fraction of soil volume (m3/m3)? | |
| `label` | WEATHER_CHECK_SOIL_MOISTURE seed-zone soil moisture | |
| `fusion` | empty | deterministic |
| `responseFormat` | one field, `soil_moisture` | unit "fraction (0-1)" is the unit string the node converts percent into |
| `truthParams` | `{}` | as `WEATHER_CHECK_TEMPERATURE` |

The comparator never receives a truth of 0; seed-zone soil moisture is above 0 everywhere on Earth outside deserts, and the three keys are not deserts.

## Example

Ask: `{"intent": "WEATHER_CHECK_SOIL_MOISTURE", "params": {"location": "Nairobi"}}`

Answer (Open-Meteo, read 2026-11-12 00:15 UTC): `{"soil_moisture": 0.193}`

## How it is scored

Each epoch the node asks one of the three questions, calls up to 3 truth sources, takes the median, and scores each miner's value against it with AbsTol 0.040. One source is enough for the intent to be ranked.

## Truth source

`truth-sources/WEATHER_CHECK_SOIL_MOISTURE.open-meteo.yaml`: Open-Meteo forecast API, key-less, `current=soil_moisture_3_to_9cm`, latitude and longitude params (the request builder converts the city in the question to its centre, as it does for existing temperature sources). Checked by hand on 2026-11-12 with the YAML's own coordinates: Des Moines 0.223, Nairobi 0.193, Ludhiana 0.091 m3/m3. The 0 to 7 cm variable was rejected: it returns `null` for Des Moines.

Once the intent is approved the same file is uploaded with `scripts/evalpool-build-truth-source.ts WEATHER_CHECK_SOIL_MOISTURE intents/truth-sources/WEATHER_CHECK_SOIL_MOISTURE.open-meteo.yaml` and `scripts/evalpool-upload.ts`. A second independent source (candidates, not tested: NASA POWER soil-wetness parameters, or ERA5-Land through the Open-Meteo archive) would need date parameters the YAML cannot fill with "today"; not written.

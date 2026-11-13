# WEATHER_CHECK_SOIL_TEMPERATURE

Status: simulated against the live Diamond (passes); not sent, the wallet holds no Sepolia ETH. Arguments: `WEATHER_CHECK_SOIL_TEMPERATURE.json`. Send with `npx tsx scripts/propose-intent.ts WEATHER_CHECK_SOIL_TEMPERATURE --send`.

## Purpose

The current soil temperature at 6 cm depth at a named city, in degrees Celsius. Seeds germinate, roots grow and pests wake up according to soil temperature, not air temperature; a common rule is "sow maize when the soil at 6 cm holds above 10 C".

## Who else would use it

Farm-management and sowing-date apps, golf-course and turf managers, landscapers and nurseries, pipeline and foundation engineers (frost depth), ecologists and beekeepers, and agents that gate an action on "is the ground warm enough". Not CropCycle-specific.

## Kind and prefix

`WEATHER_CHECK` (deterministic, kind 1), next to `WEATHER_CHECK_TEMPERATURE`; the spec copies that intent's shape.

## Request

| param | type | meaning |
|---|---|---|
| `location` | string | City or place name, or latitude,longitude (inherited from the `WEATHER_CHECK` family) |

## Response

| field | type | unit | range | scored |
|---|---|---|---|---|
| `soil_temperature_c` | number | degrees Celsius | -60 to 80 | yes |

## On-chain spec

| field | value | why |
|---|---|---|
| `comparatorCode` | 1 (absolute difference) | as for air temperature |
| `toleranceBps` | 30 | with `scale` 10 this is 3.0 C; score 0 at 6.0 C. Soil temperature at a point depends on cover and moisture, and models differ by 1 to 3 C, so the tolerance is looser than the 2.0 C of air temperature |
| `scale` | 10 | tenths of a degree |
| `questionKeys` | Des Moines, Nairobi, Ludhiana | |
| `questionTemplate` | What is the current soil temperature at 6 cm depth in {key}, in degrees Celsius? | |
| `label` | WEATHER_CHECK_SOIL_TEMPERATURE soil temperature at 6 cm | |
| `fusion`, `truthParams` | empty, `{}` | |

The comparator never gets a truth of exactly 0; a reading of exactly 0.0 C at one of the three keys in a given epoch is possible in winter at Des Moines and would simply leave that question without a reference. Nairobi and Ludhiana stay far from it.

## Example

Ask: `{"intent": "WEATHER_CHECK_SOIL_TEMPERATURE", "params": {"location": "Ludhiana"}}`

Answer (Open-Meteo, read 2026-11-12 00:15 UTC): `{"soil_temperature_c": 21.1}`

## How it is scored

AbsTol against the median of up to 3 truth sources, as above.

## Truth source

`truth-sources/WEATHER_CHECK_SOIL_TEMPERATURE.open-meteo.yaml`: Open-Meteo, key-less, `current=soil_temperature_6cm`. Checked by hand on 2026-11-12 with the YAML's coordinates: Des Moines 12.0, Nairobi 18.0, Ludhiana 21.1 C.

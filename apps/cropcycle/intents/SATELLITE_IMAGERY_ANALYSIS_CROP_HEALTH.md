# SATELLITE_IMAGERY_ANALYSIS_CROP_HEALTH

Status: simulated against the live Diamond (passes); not sent, the wallet holds no Sepolia ETH. Arguments: `SATELLITE_IMAGERY_ANALYSIS_CROP_HEALTH.json`. Send with `npx tsx scripts/propose-intent.ts SATELLITE_IMAGERY_ANALYSIS_CROP_HEALTH --send`.

## Purpose

How healthy or vigorous the crop vegetation of a named farm, field or cropland area is, or how that changed, read from satellite vegetation indices (NDVI, EVI) from Sentinel-2, Landsat or MODIS. `SATELLITE_IMAGERY_ANALYSIS_GENERAL` is a catch-all for land use, construction and damage; crop condition is the single most common agricultural use and has its own answer shape and its own right answers (an index value with a capture date and a direction of change).

## Who else would use it

Crop insurers and lenders (condition and drought-stress checks), commodity traders estimating yield, food-security and NGO monitors, agronomists and cooperatives, carbon and regenerative-agriculture verifiers, and supply-chain agents checking a sourcing region. Not CropCycle-specific.

## Kind and prefix

`SATELLITE_IMAGERY_ANALYSIS` is a judgment prefix (kind 3): empty spec, ranked on evaluation-pool question pairs.

## Request (suggested; the admin sets the schema)

| param | type | meaning |
|---|---|---|
| `location` | string | Area: place name or coordinates |
| `question` | string | What to look for (family schema) |

## Response (suggested)

| field | type | meaning |
|---|---|---|
| `location` | string | the area analysed |
| `index` | string | NDVI, EVI, ... |
| `value` | number | mean index value over the area |
| `capture_date` | date | composite or scene date |
| `change` | string | rising, falling or stable against the comparison date, with the size of the change |
| `summary` | string | one or two sentences |

## Spec

Empty: `(0,0,0,[],"","","","","")`.

## Example

Ask: "From the most recent 16-day MODIS composite, how green is the cropland around 42.0, -93.8 (farmland near Ames, Iowa)?"

Answer shape (real values from the pair generator, composite of 2026-10-16): "MODIS Terra MOD13Q1 NDVI 0.322, mean of 81 pixels in a 2.25 km window, low-to-moderate vigour; 0.058 below the 2026-09-30 composite".

## How it is scored

Ranked on question pairs; a pool is used once it has material from 5 contributors. Miners answering from real imagery should win against miners that guess from the place name, because the pairs have a checkable index value and date.

## Question-pair plan (ready)

`scripts/evalpool-build-satellite.ts` already builds exactly this kind of row from the key-less ORNL DAAC MODIS web service (level, change since the previous composite, trend over four composites; wrong answer = another place's real series, or a shifted and time-reversed series). Its output for `SATELLITE_IMAGERY_ANALYSIS_GENERAL` can be rebuilt with this intent's name and uploaded as soon as the intent exists. Limits: MODIS is 250 m and 16-day, so field-scale and Sentinel-2 (10 m, 5-day) questions need another source, a candidate is the Element 84 Earth Search STAC API plus band maths (not tested here); not built.

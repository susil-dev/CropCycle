# WEATHER_FORECAST_GROWING_DEGREE_DAYS

Status: simulated against the live Diamond (passes); not sent, the wallet holds no Sepolia ETH. Arguments: `WEATHER_FORECAST_GROWING_DEGREE_DAYS.json`. Send with `npx tsx scripts/propose-intent.ts WEATHER_FORECAST_GROWING_DEGREE_DAYS --send`.

## Purpose

Growing degree days (thermal time, heat units) accumulated at a location over a stated period, for a stated base temperature or crop: past, future or both. GDD is how agronomy predicts crop stage (emergence, flowering, maturity), pest generations and harvest dates. The organisers' own list of capabilities with no intent named it.

## Who else would use it

Crop-stage trackers and spray-timing tools, orchard and vineyard managers, pest-model services (codling moth, corn borer), seed and fertiliser companies, insurers, and energy retailers, who use the same formula as heating and cooling degree days with a different base. Not CropCycle-specific.

## Kind and prefix

`WEATHER_FORECAST` is a judgment prefix (kind 3), so the intent has an empty spec and is ranked by an evaluator adapter on question pairs. It does not fit `WEATHER_CHECK` (deterministic): a GDD total is derived from many days of temperature, and no key-less API returns it directly, so a truth source could not read it. As a judgment intent it is honest about what it is: an answer that is checked by its method and inputs, not by one reference number.

## Request (suggested; the admin sets the schema)

| param | type | meaning |
|---|---|---|
| `location` | string | City or place name, or latitude,longitude |
| `window_hours` | integer | Period length, from now forward or backward (family default) |

The base temperature, crop and start date are in the question text.

## Response (suggested)

| field | type | meaning |
|---|---|---|
| `location` | string | the place |
| `period` | string | the dates covered and whether observed, forecast or both |
| `base_temp_c` | number | base temperature used (10 C if the question names none) |
| `gdd_total` | number | accumulated growing degree days, degree-C days |
| `method` | string | formula, for example "daily mean of Tmax and Tmin minus base, floored at 0, no upper cap" |

## Spec

Empty: `(0,0,0,[],"","","","","")`. A judgment intent with any spec value reverts (`IntentCatalog: a judgment intent takes no spec`).

## Example

Ask: "How many growing degree days, base 10 C, will Des Moines accumulate over the next 14 days?"

Answer shape: `{"location": "Des Moines, United States", "period": "next 14 days from 2026-11-12 (forecast)", "base_temp_c": 10, "gdd_total": 9.4, "method": "daily mean of Tmax and Tmin minus base, floored at 0"}`. The number is illustrative, not a fetched value.

## How it is scored

Ranked on question pairs from the evaluation pool; a pool is used only once it holds material from 5 contributors.

## Question-pair plan

Build from Open-Meteo daily `temperature_2m_max` / `temperature_2m_min` (forecast and archive APIs, key-less, CC BY 4.0) with the stated formula, as `scripts/evalpool-build-weather.ts` does for forecasts: chosen = the computed GDD for a place, base and window; rejected = the value for another place or a base-temperature mix-up (a base 5 total given as base 10). Not built yet, because the intent does not exist until approved; the generator pattern, the honesty labelling (`public_api` with the exact URL) and the uploader are ready.

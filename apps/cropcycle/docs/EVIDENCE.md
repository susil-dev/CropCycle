# Evidence: what was actually run, paid and uploaded

Last updated 2026-11-12. Network: Ethereum Sepolia testnet (chain 11155111), Telegraph H2 node `http://13.237.89.59:7148`. Wallet: `0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd` (a burner key made for this app).

## Summary

| Item | Status on 2026-11-12 |
|---|---|
| Paid Telegraph asks | **0.** The wallet has no Sepolia ETH or test USDC yet, so no ask has been paid. |
| Free Telegraph quotes | Every ask in every run was quoted on the node first ($0.01 each). The quotes validate the requests and are recorded in the ledger. |
| Full cycle run (plan, sow, daily, sell) | Run for three farms on fallback data. 97 ledger rows: 51 fallbacks, 46 unavailable. Export: `evidence/ledger.json`. |
| Evaluation material uploaded | **6 uploads, 199 rows, all accepted and eligible** (in the active snapshot from epoch 2070). |
| New intent proposals | 5 prepared and simulated against the chain. Not sent: they need gas. |
| Tests | 151 pass, 0 fail (`npm test`). Typecheck clean over `src`, `scripts` and `test`. |

**The one thing not yet done is a paid request.** The hackathon requires at least one. The payment code is tested with the real client against a fake node on localhost (`test/telegraph.test.ts`), and the quote and escrow-refusal steps have run against the live node, but no payment has settled. To finish: fund the wallet (see the README), run `npm run cc -- cycle 3`, then `npm run cc -- evidence`, and update this file with the receipt hashes.

## Evaluation material (accepted by the node)

Signed with the wallet above and posted to `POST /api/evalpool/submissions`. The node's responses are logged verbatim in [`evalpool/uploads.log.jsonl`](../evalpool/uploads.log.jsonl).

| Intent | Kind | Rows | State | Pool before to after | Contributors now (needed) |
|---|---|---|---|---|---|
| `WEATHER_CHECK_TEMPERATURE` | truth source (Open-Meteo) | 1 | eligible | 6 to 7 | 6 (5) |
| `AIR_QUALITY_INDEX_GENERAL` | truth source (Open-Meteo air quality) | 1 | eligible | 305 to 306 | 3 (5) |
| `WEATHER_FORECAST_GENERAL` | question pairs | 60 | eligible, attested | 75 to 135 | 2 (5) |
| `STORM_ALERT_GENERAL` | question pairs | 60 | eligible, attested | 66 to 126 | 2 (5) |
| `SATELLITE_IMAGERY_ANALYSIS_GENERAL` | question pairs | 33 | eligible, attested | 197 to 230 | 2 (5) |
| `IMAGE_CAPTIONING_GENERAL` | question pairs | 44 | eligible, attested | 0 to 44 | 1 (5) |

Check it yourself:

```bash
curl -s "http://13.237.89.59:7148/api/evalpool/submissions/mine?submitter=0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd"
curl -s "http://13.237.89.59:7148/api/evalpool/status?intent_id=STORM_ALERT_GENERAL"
```

Notes that limit what this proves:

- A judgment pool is only used once 5 contributors have added to it. None of the four question-pair pools has reached 5, so these rows are not yet ranking any miner.
- "Attested" means the row carries an http(s) source URL. It does not mean the node verified the content.
- No row was written by a model. Weather and satellite rows are filled by a script from live Open-Meteo and MODIS data; caption rows are human-written Wikimedia Commons descriptions. Forecast and vegetation rows describe conditions at build time and age.
- The air-quality truth source may never be used: the node reports that intent as deterministic, but the chain scores it as judgment.

## Intent proposals (prepared, not sent)

| Proposed intent | Kind | Truth source or material |
|---|---|---|
| `WEATHER_CHECK_SOIL_MOISTURE` | deterministic | Open-Meteo `soil_moisture_3_to_9cm` |
| `WEATHER_CHECK_SOIL_TEMPERATURE` | deterministic | Open-Meteo `soil_temperature_6cm` |
| `WEATHER_FORECAST_GROWING_DEGREE_DAYS` | judgment | question pairs from Open-Meteo |
| `SATELLITE_IMAGERY_ANALYSIS_CROP_HEALTH` | judgment | question pairs from MODIS NDVI |
| `FINANCIAL_DATA_COMMODITY_SPOT` | judgment | question pairs from IMF commodity prices |

Each `proposeIntent` call was simulated twice against the live chain. With the real wallet state it reverts only at the bond payment (no MACHINA), which means the name, prefix, spec and description checks passed. With the bond granted in a state override, all five pass. Specs are in [`intents/`](../intents/). Commands to send them once the wallet has gas are in [decisions/evaluator.md](decisions/evaluator.md).

## What the unpaid runs show

With the wallet empty, the app's behaviour was checked on fallback data:

| Run | Result |
|---|---|
| Plan, Ludhiana (India), irrigated, after rice, 12 Nov | Field pea, onion, potato, carrot, berseem, lentil, mustard, wheat: all winter (rabi) crops. Air-quality alert at US AQI 169. |
| Plan, Ames (Iowa), 12 Nov | No crop recommended: all 36 seasonal crops fail a hard limit (too cold to establish). Earliest workable sowing about 12 Mar 2027. |
| Plan, Nakuru (Kenya), rain-fed, 12 Nov | Pigeon pea, cassava, lentil: drought-tolerant crops at the end of the short rains. |
| Plan with the weather archive failing (HTTP 500) | No crop recommended, with the reason. Covered by a regression test. |
| Daily, Ludhiana, wheat sown 20 Oct | Stage from degree days, harvest projected through climate normals, one air-quality warning, stored once across two runs. |
| Photo, six lab leaf photos | 6 of 6 correct; one below the confidence threshold and reported as uncertain. |
| Photo, 26 real field photos (not in the repo) | 3 of 26 correct. The classifier is not reliable on field photos. |
| Sell, wheat from Ludhiana | Exporting does not beat India's support price (25.85 INR/kg against a netback of about 15 INR/kg). |
| Sell, tomato from Ludhiana | Every market marked avoid: transit exceeds the 14-day shelf life. |

## Requests that could not be paid even with funds

Found while probing the node with free quotes:

- `AIR_QUALITY_INDEX_GENERAL` and `IMAGE_CAPTIONING_GENERAL` publish no input schema and refuse typed params (`400 no_input_schema`). They accept only a plain-language `query`. The gateway sends them that way, but their answers come back without typed fields, so the field check cannot pass; in practice those two values will keep coming from the fallback until the intents get a response format.
- Soil properties, seasonal climate normals, daily weather history and commodity prices have no intent at all. The ledger records each as a quote-only row. These gaps are what the intent proposals above address.

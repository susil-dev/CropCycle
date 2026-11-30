# Evidence: what was actually run, paid and uploaded

Last updated 2026-11-14; corrected 2026-12-01 (intent proposals, payment rail, test count, air-quality answers). Network: Ethereum Sepolia testnet (chain 11155111), Telegraph H2 node `http://13.237.89.59:7148`. Wallet: `0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd` (a burner key made for this app).

## Summary

| Item | Status on 2026-11-14 |
|---|---|
| Paid Telegraph asks | **55 paid, $0.55 in test USDC**, all by x402 with on-chain settlement, on 2026-11-14. 21 answers passed the app's checks and were used; 34 were billed but rejected and replaced by a fallback. Export: `evidence/ledger-paid-2026-11-14.json`. |
| Free Telegraph quotes | Every ask in every run was quoted on the node first ($0.01 each). The quotes validate the requests and are recorded in the ledger. |
| Full cycle run (plan, sow, daily, sell) | Paid run for three farms on 2026-11-14 (see below). The earlier unpaid run on fallback data is in `evidence/ledger-unpaid-2026-11-12.json`. |
| Evaluation material uploaded | **6 uploads, 199 rows, all accepted and eligible** (in the active snapshot from epoch 2070). |
| New intent proposals | **5 sent on chain** on 2026-11-14 (transactions below), to the Diamond `0x3624…b99b`. That Diamond was retired on 2026-11-17, and registrations sent there are not seen by any node, so these proposals are stranded. They have not been re-sent to the new Diamond. |
| Tests | 227 pass, 0 fail (`npm test`, 2026-12-01). Typecheck clean (`npm run typecheck`). |
| Payment rail since 2026-11-17 | The node now offers x402 (`exact`) only on Base Sepolia (`eip155:84532`) and Solana devnet. On Ethereum Sepolia it offers escrow only, paid to the new Diamond `0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b` (checked with a free, unpaid quote on 2026-12-01). The 55 x402 asks above were made before the change. CropCycle signs x402 only for Ethereum Sepolia, so it now pays by escrow (`npm run cc -- wallet deposit <usdc>`). |


## Paid run, 2026-11-14

The wallet was funded with 0.05 Sepolia ETH (Google Cloud faucet, tx `0xf2da8450bea6b4d604bda8938587f843c9a7bea7179be7752087e8b0485b9fb5`) and 10 test USDC (mint tx `0x881da743ae35d0952abbcb48362a2fbb2fea83a4aff99e696d3a793da6955438`). Then `npm run cc -- cycle <farm>` was run for the three demo farms, with the $1 a day cap on.

| Farm | Result | Paid |
|---|---|---|
| 1, Ludhiana (India) | Plan: field pea first (96). Sown, daily record with 1 alert. Sell: no candidate market imports field pea in the rule database, so sell at home. | 13 asks, $0.13 |
| 2, Ames (Iowa) | Plan correctly refuses: too cold to sow in November; earliest workable date about 14 Mar 2027. The cycle stops there. | 6 asks, $0.06 |
| 3, Nakuru (Kenya) | Plan: onion first (95). Sown, daily record with 1 alert. Sell: no destination price could be read for any market, so selling at home stays the default. | 36 asks, $0.36 |

Paid asks by intent. "Used" means every field came back `ok` and passed the app's sanity check.

| Intent | Paid | Used | Miner(s) that answered |
|---|---:|---:|---|
| `CURRENCY_EXCHANGE_CONVERT` | 5 | 5 | FinWire Currency Exchange; PREFLIGHT Infrastructure Signals |
| `SHIP_RATE_ETA_GENERAL` | 5 | 5 | PREFLIGHT Infrastructure Signals |
| `SHIPMENT_DELAY_RISK_GENERAL` | 5 | 5 | PREFLIGHT Infrastructure Signals |
| `WEATHER_FORECAST_GENERAL` | 5 | 4 | PREFLIGHT Infrastructure Signals; Environment Canada Forecast |
| `WEATHER_CHECK_TEMPERATURE` | 2 | 2 | SkyWire Observed Air Temperature |
| `WEB_SEARCH_GENERAL` | 7 | 0 | Crossref Works Web Search; Telegraph Sentinel Risk Intelligence |
| `AIR_QUALITY_INDEX_GENERAL` | 5 | 0 | ChainSight |
| `STORM_ALERT_GENERAL` | 5 | 0 | GDACS Tropical Cyclone Events |
| `LIVE_PORT_CONGESTION_GENERAL` | 5 | 0 | TxLens |
| `NEWS_SEARCH_GENERAL` | 3 | 0 | Spaceflight Reports Search |
| `RESEARCH_QUERY_GENERAL` | 3 | 0 | Fed Register Research |
| `SATELLITE_IMAGERY_ANALYSIS_GENERAL` | 3 | 0 | ChainSight |
| `CHAT_COMPLETION_GENERAL` | 2 | 0 | LiveCert; TxLens |

**What this shows.** Payment works end to end, and the answer checks earn their keep: 34 of 55 paid answers were unusable. Most came back with required fields `missing` or as raw text outside the intent's schema, often from a miner whose subject does not match the question (a spaceflight search answering a pest-news question, a Federal Register search answering a climate-outlook question). The app billed them, recorded them as not trusted, and used the free fallback, so no report was built on them. The sell stage suffers most: with no usable web-search price, it cannot rank export markets on local quotes.

**One receipt, checked by hand** (ledger row 111, `WEATHER_FORECAST_GENERAL` for Ludhiana, all six fields `ok`):

- receipt hash `0x95a27832f2953f5f56e165c64178a47586b5fc3564a764060603aa1ede95a4ed`, epoch 2090, miner PREFLIGHT Infrastructure Signals, 10000 micro-USDC
- signal hash `0x822f14b3158332d6406267f964c1fea46b200fd267eece842af1665d820e25e0`: `GET <node>/engine/v1/signal/<hash>` returns the signal with our wallet address and this intent
- settlement tx `0x024d88c23ecc3fde80ac1036c221dd7bc15e6a5bf785e26018395029ae8ad70d`: status success on Sepolia, with a transfer event on the test USDC contract
- the epoch's Merkle proof (`/v1/blocks/2090/deliveries/<receipt_hash>`) returned 404 right after the run; it appears once the epoch is settled

Every paid row in the export carries the same four values.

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

## Intent proposals (sent 2026-11-14 to the retired Diamond; not seen by any node)

Bond: 6.25 test USDC swapped for 0.664 MACHINA (approve `0x2395622b6062faf8d2053d37ec64093398081d0fa65cd79721905ffe9e354b1a`, swap `0x9dead2cf022b6350e8dfb1b6cf076f5afd6accbb2dc9f4a4ac738aec5cd82cdd`). Each proposal took a bond of about 0.107 MACHINA.

| Proposed intent | Kind | Truth source or material | `proposeIntent` tx (all status success) |
|---|---|---|---|
| `WEATHER_CHECK_SOIL_MOISTURE` | deterministic | Open-Meteo `soil_moisture_3_to_9cm` | `0x7e22eb8c4d23990ff00266a558cd8e61ca29e71634332ea999688898b13e378c` |
| `WEATHER_CHECK_SOIL_TEMPERATURE` | deterministic | Open-Meteo `soil_temperature_6cm` | `0x6da7be5486ab7f66e7e2dbdb38dda505152b4c3adb60836fd35ecf7955eb7dfb` |
| `WEATHER_FORECAST_GROWING_DEGREE_DAYS` | judgment | question pairs from Open-Meteo | `0x7e5580f97852e4dc55004699c6be032eeba2288374b6532ccc5462f2bc8ac8bb` |
| `SATELLITE_IMAGERY_ANALYSIS_CROP_HEALTH` | judgment | question pairs from MODIS NDVI | `0x559c39b47984b9ff92b744ed88af5e33ea937608e5a255c4cdaf8ffad9fa3f10` |
| `FINANCIAL_DATA_COMMODITY_SPOT` | judgment | question pairs from IMF commodity prices | `0x499f68bc6486ee2e544ea24fe0ad055b999ea7b8a4ce8e6078539dbee985e3b0` |

These went to the Diamond `0x3624…b99b`, which was retired on 2026-11-17 (Telegraph's `protocol/addresses-and-params.md`: a registration sent there is never seen). No node will review them. The new Diamond `0x72a7…a08b` has no MACHINA; `scripts/propose-intent.ts` pays its bond in test USDC. They have not been re-sent (an owner decision, as it needs a bond).

Specs are in [`intents/`](../intents/). The script's read-back of the stored proposal (`getIntentProposal`) returned an empty record: its return layout was guessed and is wrong, so the transactions' success status is the evidence, not the read-back. Two bugs in `scripts/propose-intent.ts` were found on the first attempt and fixed (it did not wait out RPC lag after the approval, and it sent the proposal without the local signer); no failed transaction reached the chain. If they are re-sent and approved, the soil truth sources and question pairs can be uploaded as described in [decisions/evaluator.md](decisions/evaluator.md).

## What the unpaid runs show

Before the wallet was funded (2026-11-12), the app's behaviour was checked on fallback data:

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

## Requests that cannot be answered usefully even when paid

Found while probing the node with free quotes:

- `AIR_QUALITY_INDEX_GENERAL` and `IMAGE_CAPTIONING_GENERAL` publish no input schema and refuse typed params (`400 no_input_schema`). They accept only a plain-language `query`. The gateway sends them that way, but their answers come back raw, without typed fields. In the paid run all 5 air-quality answers were rejected for that reason, although 2 of them held the same AQI as the free fallback a second later (rows 107 and 109: 158; rows 152 and 153: 50), 1 gave a different reading (row 127: 40, fallback 35) and 2 had no value (`aqi: null`, rows 116 and 158). Since 2026-12-01 the app reads the AQI out of a raw answer (`rawAqi` in `src/gateway.ts`) and applies the 0-500 check, so answers like rows 107 and 152 would now be used. This has not been exercised in a paid run since. Image captions still have no raw reader.
- Soil properties, seasonal climate normals, daily weather history and commodity prices have no intent at all. The ledger records each as a quote-only row. These gaps are what the intent proposals above address.

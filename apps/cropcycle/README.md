# CropCycle

A farming agent for the Telegraph Hackathon Season II (H2), Apps & Agents track, **Resources & Agriculture** mission.

CropCycle runs a farm through one crop cycle in three stages. At each stage the agent **buys the outside data it needs from Telegraph**, checks each answer before using it, and keeps the receipt.

| Stage | What the farmer gets | What the agent buys on Telegraph |
|---|---|---|
| **1. Plan** | Ranked main crops and intermediary crops for the location and season, with the reason for every score | `WEATHER_FORECAST_GENERAL`, `STORM_ALERT_GENERAL`, `AIR_QUALITY_INDEX_GENERAL`, `SATELLITE_IMAGERY_ANALYSIS_GENERAL`, `NEWS_SEARCH_GENERAL` (pest and locust reports), `RESEARCH_QUERY_GENERAL` (seasonal outlook), `CHAT_COMPLETION_GENERAL` (wording only) |
| **2. Monitor** | A once-a-day weather record, storm, frost, heat, air and disease-weather alerts, the crop's growth stage, and a diagnosis with remedies from a leaf photo | `WEATHER_CHECK_TEMPERATURE`, `WEATHER_FORECAST_GENERAL`, `STORM_ALERT_GENERAL`, `AIR_QUALITY_INDEX_GENERAL`, `NEWS_SEARCH_GENERAL`, `IMAGE_CAPTIONING_GENERAL` |
| **3. Sell** | Export markets ranked by the money that reaches the farmer, compared with selling at home | `WEB_SEARCH_GENERAL` (prices), `CURRENCY_EXCHANGE_CONVERT`, `SHIP_RATE_ETA_GENERAL`, `LIVE_PORT_CONGESTION_GENERAL`, `SHIPMENT_DELAY_RISK_GENERAL` |

The decisions themselves (crop ranking, alerts, market verdicts) are made by rules over that data and a local rule database: 49 crops (FAO ECOCROP requirements), 29 rotation rules, 70 disease rules with remedies, 24 export markets. A language model is only ever used to word an explanation.

**Network:** Ethereum Sepolia testnet (chain 11155111), Telegraph H2 node `http://13.237.89.59:7148`. Test tokens only.

## Run it in five minutes

Needs Node 22.5 or newer. Nothing else: no database server, no API keys.

```bash
cd apps/cropcycle
npm install
npm run cc -- farm demo        # three demo farms: Punjab (India), Iowa (USA), Nakuru (Kenya)
npm run cc -- plan 1           # crop plan for the Punjab farm
npm run serve                  # dashboard at http://localhost:8787
```

That works with no wallet at all. Without funds, every request is still **quoted** on Telegraph (free; it also validates the request), and the value comes from a free public API, labelled as a fallback in every report.

To pay Telegraph for real (about $0.01 per ask):

```bash
npm run cc -- wallet new       # writes a burner testnet key to .env
# send that address a little Sepolia ETH for gas, from any Sepolia faucet
npm run cc -- wallet mint 10   # 10 test USDC (anyone can mint it)
npm run cc -- wallet deposit 2 # escrow: required on Ethereum Sepolia since 2026-11-17 (x402 there is gone)
npm run cc -- cycle 1          # plan -> sow the top crop -> daily check -> sell, paying as it goes
npm run cc -- ledger --paid    # every paid request with its receipt
```

A step-by-step walk-through, including how to check a receipt on the node, is in [docs/TUTORIAL.md](docs/TUTORIAL.md).

An animated explainer of how the app works, with a glossary, is in [docs/explainer/index.html](docs/explainer/index.html) (open it in a browser). Coding agents should start from [STATUS.md](STATUS.md).

## Commands

```
npm run cc -- help
```

| Command | What it does |
|---|---|
| `farm add <name> <lat> <lon> <country> <currency> [--location ..] [--area ha] [--port ..] [--previous crop] [--irrigated yes\|no]` | Add your own farm |
| `plan <farmId> [--start YYYY-MM-DD]` | Recommend crops |
| `farm sow <farmId> <crop> [date]` | Record what is in the ground |
| `daily [farmId]` | The once-a-day check (the server also runs it daily for every farm) |
| `photo <farmId> <image path or URL> [--crop crop]` | Diagnose a leaf photo |
| `sell <farmId> <crop> <kg>` | Rank export markets |
| `cycle <farmId>` | All stages, end to end |
| `ledger [--paid]`, `evidence [file]` | Every request made; export with receipts as JSON |
| `intents [word]`, `intent <INTENT>`, `quote <INTENT> '<json>'` | Explore Telegraph for free |
| `wallet new \| status \| mint \| deposit` | Testnet wallet |

Add `--json` to `plan`, `daily`, `photo` or `sell` for the full report.

## How a value gets into a report

Every outside value goes through one function, `buy()` in [src/gateway.ts](src/gateway.ts):

1. **Reuse** a recent paid answer for the same question, if one exists (free).
2. **Ask Telegraph and pay.** The answer is used only if every field the stage needs is marked `ok` by the node and it passes a sanity check (a temperature within range, an exchange rate within 5 % of a reference and not inverted, a freight quote within 5x of an estimate).
3. **Fall back** to a free, key-less public API when Telegraph could not be paid or its answer was not good enough.
4. Write a row to the **ledger** whichever way it went: the intent, the params, who answered, the cost, the receipt hash, and why a fallback was used.

So each number in a report is labelled as one of: Telegraph paid, Telegraph reused, fallback (with the provider), or unavailable. When a value is unavailable the report says so and leaves that factor out. It never invents a number.

## Safety

- **Spend cap:** `MAX_SPEND_USD` in `.env` (default $1.00) limits what one run can pay. Asks beyond it are refused.
- **Key handling:** the key is a testnet burner, generated locally, stored only in `.env` (git-ignored, mode 600) and never printed or logged.
- **Local only:** the dashboard binds to `127.0.0.1`, because its buttons can spend the wallet.
- **Public requests:** questions sent to Telegraph are public. CropCycle sends a place name or coordinates and nothing personal.
- **Untrusted answers:** text from miners is escaped before it is shown and only affects decisions through a small set of documented keyword rules.

## What is in the repo

| Path | Contents |
|---|---|
| [src/gateway.ts](src/gateway.ts) | `buy()`: cache, paid ask, checks, fallback, ledger |
| [src/telegraph.ts](src/telegraph.ts) | Telegraph client: discovery, quotes, escrow and x402 payment, receipts |
| [src/stages/](src/stages/) | `plan.ts`, `monitor.ts`, `sell.ts` |
| [src/engine/](src/engine/) | Pure decision logic: crop scoring, degree days, alerts, netback |
| [src/data/](src/data/) | The rule database (JSON) |
| [src/vision/](src/vision/) | Photo diagnosis providers: Telegraph image intent, local classifier, Claude (optional) |
| [src/fallback/](src/fallback/) | Free public APIs used when Telegraph is not: Open-Meteo, SoilGrids, IMF prices, FX |
| [src/server.ts](src/server.ts), [public/](public/) | API and dashboard |
| [evalpool/](evalpool/), [intents/](intents/) | Evaluation material uploaded to the network, and new intents proposed |
| [test/](test/) | `npm test` (no network or wallet needed) |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Every step, decision and assumption, with per-area detail in [docs/decisions/](docs/decisions/) |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | What was actually run, paid and uploaded |

## Contributions back to the network

Most intents a farm app needs were unranked when this was built, because their evaluation pools had too few contributors. CropCycle's wallet uploaded evaluation material for six of them (two truth sources and 197 question rows built from real public data), and prepared proposals for new, reusable farm intents. Details: [docs/decisions/evaluator.md](docs/decisions/evaluator.md).

## Known limitations

- **It is decision support, not agronomy advice.** Crop requirements are species-level ranges with no cultivar data; remedies name product classes and never doses. Check with a local agronomist and the product label.
- **Prices are benchmarks unless Telegraph returns a clear local price.** The fallback is the IMF world price, the same for every market, so the ranking is then mostly a freight ranking. Tariffs, export bans, quality grades and contracts are not modelled.
- **The photo classifier is not reliable on real field photos.** It knows 14 crops (the PlantVillage set) and was trained on lab photos: 96.5 % correct on held-out lab photos, but 3 of 26 on field photos we tried. It reports "uncertain" below a confidence threshold and declines for crops it does not cover. Treat a diagnosis as a prompt to look closer, not as a finding. The model ships in `models/` (17 MB, CC BY-SA 3.0, derived from the PlantVillage dataset).
- **Most paid answers were not usable.** In the paid run of 2026-11-14 (55 asks, $0.55, receipts in [docs/EVIDENCE.md](docs/EVIDENCE.md)), 21 answers passed the checks and 34 were billed but rejected, so those values came from the fallback. Currency, freight, delay risk and weather answers were good; web search, news, research, storm, satellite and port congestion were not. Air quality was mixed: 2 of 5 answers held the same AQI as the free fallback (158 and 50) but were rejected because the app could not yet read the intent's raw answer format. It can since 2026-12-01 (`rawAqi`), but that has not been tested in a paid run.
- **Satellite input is text.** `SATELLITE_IMAGERY_ANALYSIS_GENERAL` returns written findings, used only through keyword rules.
- **Most farm intents were unranked** on the test network, so paid answers can come from weak miners. The field and sanity checks exist for that reason.

The full list is in [docs/DECISIONS.md](docs/DECISIONS.md).

# CropCycle build brief (for everyone working on this codebase)

## What we are building

CropCycle is a hackathon entry for **Telegraph Hackathon Season II (H2), Apps & Agents track, "Resources & Agriculture" mission**. It is an agent that runs one farm through three stages and **buys each piece of outside data from Telegraph**, keeping the receipt:

1. **Plan**: recommend main and intermediary crops for a location and season (weather forecast, storm risk, air quality, satellite/soil findings, pest-migration news, plus a local rule database).
2. **Monitor**: a once-a-day weather record, storm and other alerts, crop-stage tracking by growing degree days, and disease diagnosis with remedies from a crop photo.
3. **Sell**: once the crop is grown, rank export markets by net price after currency conversion, freight, port congestion and delay risk.

Telegraph is a paid marketplace for AI/data answers on Ethereum Sepolia testnet. An "intent" is a named question type with a fixed request and response schema (e.g. `WEATHER_FORECAST_GENERAL` takes `{location, window_hours}`). An ask costs about $0.01 in test USDC. Background: `../../docs/Telegraph Protocol - How It Works.md`. Official docs are cloned read-only at `/tmp/claude-1000/-home-crypto-Documents-Projects-Telegraph-Hackathon/aa533435-9e18-4606-b6e1-ded6485adea4/scratchpad/refs/{telegraph-docs,bounties,telegraph-mcp}`.

What judges do with a submission: **Run it** with a new input, **Check** the result, **Inspect** the Telegraph request and its transaction evidence, **Break it** with a reasonable failure case, **Reproduce** it. Technical quality and mainnet readiness is the largest rubric item. So: real behaviour over demo polish, honest labelling of where each value came from, and graceful handling of failures.

## The codebase (TypeScript, ESM, Node 24, no build step: run with `tsx`)

App root: `/home/crypto/Documents/Projects/Telegraph-Hackathon/apps/cropcycle`

Already written. Read these before you write anything:

| File | What it gives you |
|---|---|
| `src/types.ts` | All shared types: `Farm`, `Bought`, `CropRule`, `RotationRule`, `DiseaseRule`, `MarketRule`, and the stage reports `PlanReport`, `DailyReport`, `PhotoReport`, `SellReport`. **These are the contract between stages and the dashboard.** If you truly need a new field, add an optional one; never rename or remove. |
| `src/gateway.ts` | `buy(intent, params, opts)`: the **only** way to get outside data. It tries a cached paid answer, then a paid Telegraph ask (trusted only if every field in `opts.need` is `ok` and `opts.sanity` passes), then your `opts.fallback` (a free, key-less public API). It writes every attempt to the `asks` ledger and returns a `Bought`. Also `telegraph()` (the client: `quote()`, `getIntent()`, `listMiners()`, `leaderboard()`), `payingStatus()`, `totalCost(evidence)`. |
| `src/db.ts` | SQLite (`node:sqlite`). `db()`, `addFarm/getFarm/listFarms/updateFarm`, `saveReport/latestReport/listReports`, `addAlert/listAlerts`, `useMemoryDb()` for tests. Tables: `farms`, `asks`, `weather_log`, `alerts`, `reports`. |
| `src/data/index.ts` | Loads the rule database: `crops`, `rotations`, `diseases`, `markets`, `cropById()`. The JSON files are being written in parallel; a missing file loads as `[]`. |
| `src/telegraph.ts`, `src/wallet.ts`, `src/config.ts` | Low-level client, wallet helpers, settings. |

## Rules

1. **All outside data goes through `buy()`**, including data that has no Telegraph intent yet (pass a descriptive intent you would want, see rule 4). Collect every `Bought` into the report's `evidence` array, and set `cost_usd` with `totalCost()`.
2. **Never use a value from a Telegraph answer unless `bought.trusted` is true.** When it is not, use the fallback value or leave the factor out and say so in `assumptions` / `notes`. Never invent a number. A report with a `null` and an honest note beats a made-up figure.
3. **Always give `buy()` a fallback when a free key-less public API exists** (Open-Meteo forecast/archive/air-quality, ISRIC SoilGrids, Frankfurter FX, etc.), mapped into the intent's response field names. The wallet is currently **unfunded**, so right now every ask is quoted for free and then answered by the fallback; once funded the same code pays Telegraph. Your code must work in both modes without changes. Do not add any API that needs a key.
4. **Check the live schema before you use an intent**: `curl -s http://13.237.89.59:7148/engine/v1/intents/<INTENT>` shows `request.params` and `response.fields`. A free quote validates params: `telegraph().quote({intent, params})` returns the price or throws `400 invalid_params`. Two intents publish no schema (`AIR_QUALITY_INDEX_GENERAL`, `IMAGE_CAPTIONING_GENERAL`): probe them with quotes to find what they accept and write down what you find. Requests are public on Telegraph, so keep personal data out of params.
5. **Decisions are rule-based and reproducible.** Scoring, alert thresholds and rankings are pure functions of the gathered data and the rule database. Language-model output is only ever used to *explain* a decision, never to make it.
6. TypeScript strict, ESM imports with a `.js` suffix (`import { buy } from "../gateway.js"`). Run `npx tsc --noEmit` and your tests (`npm test`, Node's built-in `node:test` + `node:assert`, files in `test/*.test.ts`) before you finish. Tests must not need the network or a wallet: unit-test the pure functions, and for stage functions use `useMemoryDb()` and stub `fetch` or pass data in.
7. **Only touch the files you own** (listed in your task). Do not edit `types.ts`, `gateway.ts`, `db.ts`, `config.ts`, `telegraph.ts`, `package.json` unless your task says so; if you need a change there, say so in your final message. You may add a dependency only if your task says you may.
8. Do not read, print or copy `.env` (it holds a private key). The wallet address is in `wallet-address.txt`.
9. **Write down your decisions.** Put a file at `docs/decisions/<your-area>.md` listing, as you go: each decision you made and why, each assumption, each thing you tried that did not work, and every limitation a user should know. Plain, specific sentences. This is a required deliverable: the project owner will read it.
10. Comment code the way the existing files do: a short header saying what the module is for, and comments only where the reason is not obvious.

## Stage entry points (the dashboard and CLI will import exactly these)

```ts
// src/stages/plan.ts
export async function runPlan(farmId: number, opts?: { season_start?: string /* ISO date, default today */ }): Promise<PlanReport>;
// src/stages/monitor.ts
export async function runDaily(farmId: number): Promise<DailyReport>;
export async function analyzePhoto(farmId: number, image: string /* local path or https URL */, opts?: { crop?: string }): Promise<PhotoReport>;
// src/stages/sell.ts
export async function runSell(farmId: number, opts: { crop: string; quantity_kg: number }): Promise<SellReport>;
```

Each one saves its report with `saveReport(farmId, kind, report)` before returning it.

## Useful live facts (checked 2026-11-12)

- Node: `http://13.237.89.59:7148`. Epochs are 3 hours.
- Farm-relevant intents and their class: `WEATHER_FORECAST_GENERAL` (judgment; params `location`, `window_hours` 1-240), `WEATHER_CHECK_TEMPERATURE` (deterministic; `location` = place name or "lat,lon"), `STORM_ALERT_GENERAL` (judgment; `location`, `window_hours`), `AIR_QUALITY_INDEX_GENERAL` (deterministic; schema not published), `SATELLITE_IMAGERY_ANALYSIS_GENERAL` (judgment; `location`, `question`; returns text findings, not pixels), `IMAGE_CAPTIONING_GENERAL` (judgment; schema not published), `NEWS_SEARCH_GENERAL` / `WEB_SEARCH_GENERAL` (`query`), `RESEARCH_QUERY_GENERAL` (`question`), `QUESTION_ANSWERING_GENERAL`, `CHAT_COMPLETION_GENERAL`, `CURRENCY_EXCHANGE_CONVERT` (`from_currency`, `to_currency`, `amount`), `SHIP_RATE_ETA_GENERAL` (`origin`, `destination`, `weight_kg`), `LIVE_PORT_CONGESTION_GENERAL` (`port`), `CARRIER_SERVICEABILITY_GENERAL`, `WAREHOUSE_INVENTORY_GENERAL` (`sku`, `warehouse`), `SHIPMENT_DELAY_RISK_GENERAL`, `ROUTE_ETA_GENERAL`, `LIVE_SHELF_PRICE_GENERAL`, `SENSOR_TELEMETRY_VERIFY_GENERAL`, `WEATHER_FORECAST_VERIFY_GENERAL`.
- Known defects on the beta node: an unranked intent can route to a dead miner; a miner can answer 200 with an error inside (billed, so check `field_status`); `FX_NOW_EUR` answers were reported inverted (sanity-check FX against a fallback).

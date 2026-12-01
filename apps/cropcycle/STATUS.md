# CropCycle: status and map for coding agents

Read this before opening the code. It says what the app is, where everything lives, the rules the code follows, what is finished and what is not. Last updated 2026-12-01.

Keep it current: when you change behaviour, a file's role, a command or the state of the project, update the matching section here in the same change.

## 1. What this is

CropCycle is an entry for the Telegraph Hackathon Season II (H2), Apps & Agents track, Resources & Agriculture mission. Season II closes 2026-12-01 23:59 UTC.

It is a farming agent with three stages:

| Stage | Output | Entry point |
|---|---|---|
| Plan | Ranked main crops and intermediary crops for a place and season, with a reason for every score | `src/stages/plan.ts` |
| Monitor | A once-a-day weather record, alerts (storm, frost, heat, air, pest, disease weather), crop growth stage, and leaf-photo diagnosis with remedies | `src/stages/monitor.ts` |
| Sell | Export markets ranked by what reaches the farmer after freight, compared with selling at home | `src/stages/sell.ts` |

The agent buys outside data from Telegraph (a paid marketplace of data and AI answers on Ethereum Sepolia testnet), checks every answer, falls back to a free public API when the answer is unusable, and records every request in a ledger.

## 2. Current state

| Item | State |
|---|---|
| Code | Complete and working end to end. 227 tests pass (`npm test`, 2026-12-01). `npm run typecheck` is clean. |
| Paid Telegraph run | Done 2026-11-14: 55 paid asks, $0.55 test USDC, all x402 with on-chain settlement. 21 answers usable, 34 billed but rejected. See `docs/EVIDENCE.md`. |
| Evaluation material | 199 rows uploaded and accepted on six intents (2026-11-12). |
| Intent proposals | Five sent 2026-11-14 to the **retired** Diamond `0x3624…`, so no node will ever see them. Re-send to the new Diamond is ready and dry-run clean (bond now $1 test USDC each): `npx tsx scripts/propose-intent.ts <NAME> --send`. Not sent yet (2026-11-30). |
| Payment rail | Since the 2026-11-17 redeploy the node offers x402 only on Base Sepolia and Solana devnet; Ethereum Sepolia is escrow only. Escrow funded with 2 test USDC on the new Diamond on 2026-11-30 (deposit tx `0x41af2286…`); a paid escrow ask was verified the same day. |
| Own miner | `miner/` (CropCycle Farm Signals: forecast, storm alert, news search, current temperature, recorded weather), deployed to https://cropcycle-miner.netlify.app (public) and **registered on chain 2026-12-01 as registration 6308** with 5 intents. See section 16 and `docs/MINER_AND_EVALUATOR.md`. |
| Independent rubric score | 34, 40, 41 out of 100 over three rounds, before the paid run (`docs/review/`). Winning needs 70, with 24 of 35 on technical quality. |
| Git | Repo root is two levels up (`Telegraph-Hackathon/`), remote `github.com/susil-dev/CropCycle`. **The repo is private at the owner's request. Do not make it public or suggest it.** |
| Wallet | Burner address `0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd`, funded with Sepolia ETH, test USDC (11.19 on 2026-11-30) and 2 USDC escrow on the new Diamond. MACHINA is no longer used. |

Not done, and only the owner can do them: demo video, public posts, outside users, judge access to the repo, starring `telegraphprotocol/bounties`.

Open design decision (owner has not said yes): a regional crop prior. See section 13.

## 3. Rules the code follows

Break these and the app's claims stop being true.

1. **All outside data goes through `buy()` in `src/gateway.ts`.** No stage calls an API directly. The one exception is the farmer's own photo (`src/vision/image.ts`), which is input, not bought data.
2. **Every `buy()` call writes one row to the `asks` table**, whether it was paid, reused, a fallback or unavailable. Reports cite ledger row ids.
3. **Decisions are rules, not model output.** Crop ranking, alerts, growth stage, diagnosis mapping and market verdicts are pure functions in `src/engine/` and `src/vision/match.ts`. A language model may only reword a summary. Text answers (news, satellite, research) affect a score only through the keyword rules in `src/engine/cropScore.ts`.
4. **A paid answer is used only if every needed field has `field_status` "ok" and it passes the caller's sanity check.** Otherwise it is recorded as billed and untrusted, and the fallback is used. The one exception is an intent with no response format, whose answers are always raw: there the caller passes a `raw` reader that must find every needed field (recorded as `"ok-raw"`), and the sanity check still applies. Two have one: `AIR_QUALITY_INDEX_GENERAL` (`rawAqi`) and `CHAT_COMPLETION_GENERAL` (`rawReply`: `answer` accepted as `reply`, which must name the first crop; this intent is quote-only in `src/routing.ts`, so it matters only with `CROPCYCLE_QUOTE_ONLY=off`).
5. **Never pay twice.** A timeout or dropped connection during a paid ask is not retried.
6. **The spend cap is hard.** `MAX_SPEND_USD` per UTC day, reserved before paying, safe under parallel asks.
7. **Engine functions do no I/O.** Stages gather data; engines compute. Tests rely on this.
8. **Every value in a report carries its source**: Telegraph paid, reused, a named public fallback, or unavailable. Nothing is invented when data is missing; the plan stage refuses without climate data.
9. **Testnet only.** Ethereum Sepolia, chain 11155111.

## 4. Secrets and safety

- `.env` holds the burner private key. **Never read, print, log or copy it.** Code reads it only through `src/config.ts`. Use `npm run cc -- wallet status` to see the address and balances.
- `.env`, `data/*.db*`, `data/uploads`, `data/cache`, `node_modules` and `models/*/*.pt` are git-ignored.
- Commit only when the owner asks. Pushing needs the owner's terminal: there are no GitHub credentials in agent shells.
- Sending transactions or paid asks spends test funds. The owner authorised paid runs, evaluation uploads and the five proposals; ask before anything new on chain.

## 5. Stack

TypeScript, ES modules, Node 22.5 or newer (developed on Node 24). No build step: everything runs through `tsx`. No web framework and no database server.

| Piece | Used for |
|---|---|
| `node:sqlite` | The local database (`data/cropcycle.db`, WAL mode, 15 s busy timeout) |
| `node:http` | The dashboard server |
| `viem` | Wallet, signing, contract calls on Sepolia |
| `@x402/fetch`, `@x402/evm` | x402 payment (EIP-3009 signed transfer) |
| `onnxruntime-node`, `sharp` | Local leaf-disease classifier and image decoding |
| `tsx --test` | Tests, Node's built-in runner |

## 6. Commands

Run from `apps/cropcycle/`.

```bash
npm install
npm test                     # 227 tests, no network
npm run typecheck
npm run serve                # dashboard on http://localhost:8787 (PORT)
npm run cc -- help
```

CLI commands (`src/cli.ts`):

| Command | Does |
|---|---|
| `farm add <name> <lat> <lon> <country> <currency> [--location --area --port --previous --irrigated]` | Add a farm. Decimal coordinates only; real ISO country and currency codes only. |
| `farm demo`, `farm list`, `farm sow <id> <crop> [date]` | Demo farms (Punjab, Iowa, Nakuru), list, record sowing |
| `plan <id> [--start YYYY-MM-DD]` | Crop plan |
| `daily [id]` | Daily record for one or all farms |
| `photo <id> <path or https URL> [--crop]` | Leaf-photo diagnosis |
| `sell <id> <crop> <kg>` | Rank export markets |
| `cycle <id>` | Plan, sow the top crop, daily, sell. Stops if no crop suits or the sowing window is not open. **It changes the farm's sown crop.** |
| `ledger [--paid]`, `evidence [file]`, `alerts` | Requests made; export with receipts; stored alerts |
| `intents [word]`, `intent <NAME>`, `quote <NAME> '<json>'` | Free Telegraph discovery and quotes |
| `wallet new\|status\|mint <usdc>\|deposit <usdc>` | Burner key, balances, mint test USDC, fund escrow |

Scripts (`scripts/`, run with `npx tsx`): `evalpool-build-*.ts`, `evalpool-upload.ts`, `evalpool-status.ts` (evaluation material); `get-machina.ts`, `propose-intent.ts` (intent proposals; `--send` transacts); `fetch-model.ts` (builds the ONNX model); `try-*.ts`, `smoke.ts` (manual checks).

## 7. Settings (`.env`, see `.env.example`)

| Variable | Meaning | Default |
|---|---|---|
| `PRIVATE_KEY` | Burner testnet key. Counts only if it is `0x` plus 64 hex. Empty means quote-only mode with fallbacks. | empty |
| `TELEGRAPH_NODE_URL` | H2 node | `http://13.237.89.59:7148` |
| `TELEGRAPH_PAYMENT` | `auto` (escrow, then x402), `escrow`, `x402` | `auto` |
| `MAX_SPEND_USD` | Spend cap per UTC day | `1.00` |
| `ANTHROPIC_API_KEY` | Optional third photo provider. Counts only if it starts with `sk-ant-`. | empty |
| `CROPCYCLE_DB` | SQLite path | `data/cropcycle.db` |
| `PORT` | Dashboard port | `8787` |
| `SEPOLIA_RPC_URL` | RPC override | a public Sepolia RPC |
| `CROPCYCLE_NO_DAILY=1` | Turns off the server's daily job | off |
| `CROPCYCLE_RETRY_MS=0` | No retry delay (tests set it) | backoff |
| `CROPCYCLE_NORMALS_CACHE`, `CROPCYCLE_MODEL_DIR` | Cache and model locations | under `data/`, `models/` |

## 8. File map

```
apps/cropcycle/
  src/
    config.ts        loads .env, contract addresses, paths
    types.ts         Farm, Bought, rule types, PlanReport, DailyReport, PhotoReport, MarketOption, SellReport
    db.ts            schema, migrate(), farms/asks/weather_log/alerts/reports access
    gateway.ts       buy(): cache -> paid ask -> checks -> fallback -> ledger row
    telegraph.ts     Telegraph client: discovery, quote, pay (escrow or x402), spend cap, receipts
    routing.ts       DIRECT_MINERS (asked of our own miner) and QUOTE_ONLY (never paid) intents
    wallet.ts        burner key, mint test USDC, escrow deposit, balances
    dates.ts         isRealDate, sowingDateProblem, isCountryCode, isCurrencyCode, todayUtc
    cli.ts           all CLI commands
    server.ts        node:http API + static dashboard, guard(), per-farm lock, daily job
    evalpool.ts      evaluation-pool client: validate, sign (EIP-191), upload, read back
    stages/
      plan.ts        gathers conditions, calls engine/cropScore, builds PlanReport
      monitor.ts     runDaily(), analyzePhoto(), farmLocalDate()
      sell.ts        gathers price/FX/freight/congestion/delay, calls engine/netback, builds SellReport
    engine/          pure functions, no I/O
      cropScore.ts   hard limits, weighted factors (WEIGHTS), rotation and keyword points, sow window
      season.ts      date helpers
      gdd.ts         growing degree days, crop stage, harvest estimate
      alerts.ts      THRESHOLDS and the daily alert rules
      netback.ts     price parser, netback maths, verdicts, market choice, ranking, recommendation
    fallback/        free public sources, each called only from a buy() fallback
      weather.ts     Open-Meteo forecast + 5-year daily normals (archive), disk cache, 429 handling
      current.ts     Open-Meteo current conditions; GDELT news
      air.ts         Open-Meteo air quality
      soil.ts        SoilGrids pH and texture
      fx.ts          Frankfurter, open.er-api
      prices.ts      IMF commodity prices (SDMX)
      freight.ts     distance-based freight and transit estimate
      trade.ts       UN Comtrade import shares
    vision/
      index.ts       provider chain: Telegraph caption -> local classifier -> Claude; first confident reading wins
      image.ts       loadImage, sniffMime, assertPublicUrl, isPublicIp (SSRF guard)
      telegraph.ts   IMAGE_CAPTIONING_GENERAL provider
      local.ts       ONNX PlantVillage classifier
      claude.ts      optional Claude vision provider
      match.ts       maps labels and captions to DiseaseRule (handles negation: "no signs of blight")
    data/            the rule database (JSON) and its loader index.ts
      crops.json     49 crops: temperature, rain, pH ranges, textures, cycle, GDD, stages, tolerances, yield, shipping, HS code
      rotations.json 29 rotation rules (previous -> next, points, reason, source)
      diseases.json  70 disease rules: crop, symptoms, favoured_by, remedies, classifier_labels
      markets.json   24 export markets: country, currency, port, imports, requirements
  public/index.html  the dashboard (one file, no framework): Plan, Monitor, Sell, Requests and receipts
  models/plantvillage-mnv3l/   model.onnx (17 MB, 38 classes), labels.json, model_card.json
  test/              telegraph, guards, data, plan, monitor, sell, evalpool, routing, miner tests; fixtures/plan-normals
  miner/             CropCycle's own Telegraph miner (section 16)
  scripts/           see section 6
  intents/           five proposed intents (JSON spec + .md rationale), truth-sources/*.yaml
  evalpool/          uploaded question pairs, truth sources, upload log, MODIS cache
  evidence/          ledger-paid-2026-11-14.json, ledger-unpaid-2026-11-12.json
  docs/              see section 13
```

## 9. How the main paths work

### buy(intent, params, opts) in `src/gateway.ts`

Options: `need` (fields that must be "ok"), `sanity` (value check), `fallback` (free source), `maxAgeHours` (cache age), `retries`, `quoteOnly`, `query` (plain-language form), `raw` (reads the needed fields from a raw answer of an intent with no response format).

1. Look for a recent trusted paid row with the same intent and params within `maxAgeHours`. If found, reuse it (mode `cache`, cost 0).
2. Otherwise ask Telegraph. A quote is always requested (free; it also validates params).
3. If paying is possible, pay and read the answer. Check `need` fields and `sanity`.
4. If the answer fails, or paying is not possible, call `fallback` (mode `fallback`). With no fallback the value is `unavailable`.
5. Write the ledger row and return a `Bought` value with its source.

Failure handling: `400 invalid_params` is not retried; 5xx is retried with backoff; a timeout is not retried; no funds switches paying off for 60 s (`payingOff`); a reached cap holds until UTC midnight.

### Paying, in `src/telegraph.ts`

`POST /engine/v1/ask {intent, params}` returns `402` with a `PAYMENT-REQUIRED` header (base64 JSON listing `exact` and `escrow` options). The client reserves the amount against the cap, then pays:

- **escrow**: `personal_sign` of the node's template, sent in `X-PAYMENT`. Needs a prior deposit. Settles once per epoch (3 hours).
- **x402 exact**: an EIP-3009 signed USDC transfer, sent in `PAYMENT-SIGNATURE`. Settles on chain per ask. The paid run used this for all 55 asks; since 2026-11-17 the node offers it only on Base Sepolia and Solana, which this client does not sign for, so asks now pay by escrow. `pay()` keeps only `exact` options on `x402Networks` (Ethereum Sepolia); if none is left and escrow is empty, it throws before signing anything, naming the offered networks and `wallet deposit`.

Routing, in `src/routing.ts`: intents our own miner serves are sent as direct asks (`POST /engine/v1/ask/{miner}`); if the node refuses a direct ask before payment (for example `404 miner_not_found`), the same ask goes to the router. Five intents whose paid answers never passed the checks are quote-only and use their fallback. `CROPCYCLE_DIRECT=off` and `CROPCYCLE_QUOTE_ONLY=off` turn either off.

A `200` carries `result`, `field_status`, `signal_hash` and a receipt header (`X-TELEGRAPH-RECEIPT` or `X-PAYMENT-RESPONSE`) with `receipt_hash`, `epoch_id` and `tx_hash`.

### Plan

Gathers: 10-day forecast, storm risk, air quality, satellite findings, pest news, seasonal outlook (Telegraph), plus soil (SoilGrids) and 5-year daily climate normals (Open-Meteo archive), which have no intent. `engine/cropScore.ts` then:

1. Applies hard limits and rejects with a reason (perennial crop, temperature outside the absolute range, too late before winter, winter-kill, frost days for a frost-sensitive crop, rain outside the absolute range, not enough heat to mature).
2. Scores the rest with weighted factors: temperature 0.24, water 0.21, season use 0.12, cycle 0.11, frost 0.08, farm scale 0.07, pH 0.06, texture 0.06, air 0.03, storm 0.02. A factor with no data is dropped and the rest renormalised.
3. Adds points: rotation rules, keyword rules, nitrogen-fixer bonus for intermediary crops, and -15 for potato and vegetables on a rain-fed farm over 200 ha. Scores above 90 are compressed so they do not pile up at 100.

Refuses when the place is water or climate data is missing.

### Monitor

`runDaily`: one `weather_log` row per farm per local date (idempotent), growing degree days (`GDD = max(0, (min(Tmax, upper) + Tmin) / 2 - base)`), stage from the crop's `stages[].gdd_fraction`, harvest date projected through normals, alerts from `engine/alerts.ts` (stored once). The server runs it daily per farm.

`analyzePhoto`: providers in order, first confident reading wins; an uncertain reading is reported as uncertain; with no reading the farmer gets a manual checklist. The local model covers 14 crops.

### Sell

Chooses candidate markets from `markets.json` (weighted by import share from UN Comtrade), buys a destination price (web search, parsed; fallback IMF world benchmark), FX, freight and transit, port congestion and delay risk. `engine/netback.ts` computes netback = price - ocean freight - handling - inland haul (FOB-parity basis leaves out ocean freight), then a verdict: sell if netback is at least 15% above the home price and nothing blocks it (shelf life against transit plus a 3-day buffer).

## 10. Database (`src/db.ts`)

| Table | Holds |
|---|---|
| `farms` | name, location, lat, lon, country, currency, area_ha, port, current_crop, sown_on, previous_crop, irrigated (added by `migrate()`) |
| `asks` | The ledger: at, farm_id, stage, intent, params, mode (`paid`, `cache`, `fallback`, `unavailable`), trusted, value, field_status, cost_usd, quote_usd, miner, rail, receipt_hash, signal_hash, epoch_id, tx_hash, receipt, provider, note, ms |
| `weather_log` | One row per farm per date: temperatures, rain, humidity, wind, storm risk, AQI, GDD, raw JSON |
| `alerts` | level (`info`, `watch`, `warning`, `severe`), kind, message, action, ask_id |
| `reports` | Stage outputs stored whole as JSON: kind `plan`, `daily`, `photo`, `sell` |

## 11. HTTP API (`src/server.ts`)

Binds 127.0.0.1 only. `guard()` requires a localhost Host header, GET or POST only, and for POST a same-site Origin and `Sec-Fetch-Site` plus a JSON or image content type. One request per farm at a time (`exclusive()`).

| Route | Does |
|---|---|
| `GET /api/status` | App and wallet status |
| `GET /api/crops` | Crop list |
| `GET /api/farms`, `POST /api/farms` | List, add |
| `GET /api/farms/:id` | One farm and its stored data |
| `POST /api/farms/:id/plan\|sow\|daily\|sell\|photo` | Run a stage. Photo accepts image bytes (sniffed before saving) or an https URL (public addresses only). |
| `GET /api/ledger?limit=&farm=` | Ledger rows |
| `GET /api/signal/:hash` | Proxies the node's record for a signal |

## 12. Telegraph facts found on the live network

- Node `http://13.237.89.59:7148`. The documented devnode host does not resolve from here.
- Diamond contract `0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b` since 2026-11-17 (it replaced `0x3624EB01…b99b`, now retired: balances and registrations there are not seen). Test USDC `0xcc194e1a843B658526D0D5C431f670028582Ae17` (anyone can mint). The new Diamond has no MACHINA token; all bonds are test USDC. Escrow balance is read from the node (`GET /v1/ledger/account/<address>`), not the contract.
- A direct ask (`POST /engine/v1/ask/{minerId}`) names the miner; a `miner` field on a routed ask is ignored.
- GDELT reads a lowercase `or` as a boolean and refuses it outside parentheses, and rate-limits to one request per 5 seconds; `miner/core.ts` `gdeltQuery()` rewrites plain phrases.
- Live intents carry a `_GENERAL` suffix. An ask costs about $0.01.
- `AIR_QUALITY_INDEX_GENERAL` and `IMAGE_CAPTIONING_GENERAL` have no input schema: typed params get `400 no_input_schema`, so they are sent as `{intent, query}` and their answers have no typed fields. AQI answers are read with `rawAqi` (`src/gateway.ts`); in the paid run the two raw AQI answers (rows 107, 152) matched the fallback but were discarded, because that reader did not exist yet.
- In the paid run, usable intents were `CURRENCY_EXCHANGE_CONVERT`, `SHIP_RATE_ETA_GENERAL`, `SHIPMENT_DELAY_RISK_GENERAL`, `WEATHER_FORECAST_GENERAL`, `WEATHER_CHECK_TEMPERATURE`. Unusable: web search, news, research, storm alert, air quality, satellite, port congestion, chat completion (missing fields, or a miner on an unrelated subject).
- Evaluation uploads: `POST /api/evalpool/submissions?intent_id=&submitter=` with an EIP-191 signature over a five-line message (`X-Evalpool-Signature`, `X-Evalpool-Nonce`). No gas. A judgment pool needs five contributors before its rows count.
- Proposing an intent took a bond of 0.107 MACHINA and 2.7M to 5.5M gas on the retired Diamond (the 2026-11-14 proposals). The new Diamond has no MACHINA: `scripts/propose-intent.ts` pays the bond in test USDC (about $1 each, see section 2).

## 13. Known gaps

| Gap | Detail |
|---|---|
| Crop ranking has no regional knowledge | Climate fit only. Before 2026-12-01, onion ranked first for an 800 ha Saskatchewan farm, chickpea first for a 400 ha rain-fed Rosario farm in December, and lentil sat in Kano's wet-season top 8. Two narrow rules now cover the last two (chickpea and lentil optimum 25 C; -15 points for potato and vegetables on rain-fed farms over 200 ha; `docs/decisions/plan.md` section 12). Still wrong: wheat is outside Ludhiana's top six, mustard ranks in a Pampas summer, and maize is not in Kano's top 8. Fix: a regional prior from crop-area statistics. Not started; needs the owner's yes. |
| Photo diagnosis is unreliable on field photos | 96.5% on lab photos, 3 of 26 on real field photos. Reports say "uncertain" below a threshold. |
| Sell prices are usually a world benchmark | Web-search answers were unusable in the paid run, so every market gets the same IMF price and the ranking is mostly freight. Tariffs, bans and grades are not modelled. |
| `getIntentProposal` read-back | `scripts/propose-intent.ts` decodes it with a guessed layout and prints an empty record. Transaction status is the proof. |
| Demo database state | After the paid run, farm 1 has field pea sown and farm 3 has onion. |
| No hosted deployment | Local CLI and localhost dashboard only. |

## 14. Where to read more

| File | Content |
|---|---|
| `docs/DECISIONS.md` | Every step, decision (D1 to D19) and assumption; sections 7 to 9 cover the three review rounds, section 10 the paid run |
| `docs/EVIDENCE.md` | What ran, what was paid, receipts, transaction hashes, uploads |
| `docs/SUBMISSION.md` | Commercial answers, unit economics, video script, draft posts, checklist |
| `docs/TUTORIAL.md` | Walk-through including verifying a receipt |
| `docs/decisions/{data,plan,monitor,sell,evaluator}.md` | Per-area reasoning, thresholds and sources |
| `docs/review/rubric-score-{1,2,3}.md` | Independent judge reports |
| `docs/research/anjoman-findings.md` | Notes on the Anjoman site and the hackathon rules |
| `docs/explainer/index.html` | Animated explainer for people |
| `README.md` | Quick start and limits |

## 15. Working here

- Add an outside data source: write a function in `src/fallback/`, call it only as the `fallback` of a `buy()` in a stage, and give `buy()` the `need` fields and a `sanity` check.
- Add a rule or threshold: put it in the engine as a named constant with its reason, and add a test. Record the reasoning in the matching `docs/decisions/*.md`.
- Add a crop, disease or market: edit the JSON in `src/data/`; `test/data.test.ts` checks shape and cross-references.
- Tests must not touch the network. `test/telegraph.test.ts` runs the real client against a fake node on localhost; plan tests use saved normals in `test/fixtures/`.
- After a change: `npm run typecheck && npm test`.

## 16. Own miner (`miner/`)

CropCycle Farm Signals answers `WEATHER_FORECAST_GENERAL`, `STORM_ALERT_GENERAL`, `NEWS_SEARCH_GENERAL`, `WEATHER_CHECK_TEMPERATURE` and `WEATHER_FORECAST_VERIFY_GENERAL` (the last two added and deployed 2026-12-01, in `miner/records.ts`; deploy `6b0f08f2356aba3a78425df2`). **Registered on chain 2026-12-01: registration 6308** (register tx `0xe38a7fad…2181`). Do not run `miner:register -- --send` again: it would register a duplicate; use `--update 6308` after a YAML change. Forecast, storm and news use the same code the app uses for its fallbacks (`src/fallback/weather.ts`, `src/fallback/current.ts`), so the paid answer and the fallback cannot disagree. Places may be names (geocoded by Open-Meteo) or `lat,lon`.

| File | Role |
|---|---|
| `miner/core.ts` | Place resolution with the place guard (`placeNote`: resolved place, coordinates, same-named alternatives), window sizing, forecast with farm notes and ECMWF-GFS spread, storm, GDELT query rewrite and news, `fetchRetry` |
| `miner/records.ts` | `WEATHER_CHECK_TEMPERATURE` (median of Open-Meteo, ECMWF and nearest METAR) and `WEATHER_FORECAST_VERIFY_GENERAL` (ERA5 or recent analysis, NASA POWER cross-check, refuses today and future days) |
| `miner/http.ts` | GET handler: intent fields as JSON, or a real HTTP error (so the caller is not charged) |
| `miner/netlify/functions/*.mts` | `/v1/forecast`, `/v1/storm`, `/v1/news`, `/v1/health` |
| `miner/public/miner.yaml` | The registered YAML (id 7311202, slug `cropcycle-farm-signals`); its SHA-256 goes on chain |
| `scripts/stage-miner.sh` | `npm run miner:stage`: copies only the miner's files into `.miner-stage/` for deploy, so `.env` can never be uploaded |
| `scripts/register-miner.ts` | `npm run miner:register [-- --send] [--update <id>]`: hashes the served YAML, checks it equals the local file, checks the endpoints, then registers (bond 1.20 test USDC for 3 intents) |

Netlify project `cropcycle-miner` (site id `ca6ba2bb-99ac-4a2e-a59e-f142410a68cb`). After any change to `miner/` or the two fallback files: stage, deploy, and if `miner.yaml` changed, `--update <registrationId>`.

New miners get routed traffic only after the epoch tournament scores them, so the app asks this miner directly.

Miners-track and Evaluators-track write-up, research and failure-mode evaluation material: `docs/MINER_AND_EVALUATOR.md`. Generator: `scripts/evalpool-build-failure-modes.ts` (pairs for `NEWS_SEARCH_GENERAL` and `WEATHER_FORECAST_VERIFY_GENERAL`, uploaded 2026-12-01: 26 and 60 rows, all accepted).

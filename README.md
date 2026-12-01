# CropCycle

A farming agent, a Telegraph miner, and evaluation material, built for **Telegraph Hackathon Season II (H2)**, Mission 06 **Resources & Agriculture**. All on the **Ethereum Sepolia testnet** with test tokens only.

CropCycle runs one farm through a crop cycle: **plan** what to grow, **monitor** the crop daily, and **sell** at harvest. At each step it buys the outside data it needs from the Telegraph network, $0.01 a request, checks every answer before using it, and keeps a receipt. Bad paid answers are recorded, not trusted, and replaced by a labelled free fallback.

> **If you are an AI agent:** read this file, then [`apps/cropcycle/STATUS.md`](apps/cropcycle/STATUS.md) (the working state, the rules the code must keep, and the file map). Do not make the repository public, do not commit `.env`, and do not run any `--send` command without the owner's say-so (see [Rules for agents](#rules-for-agents)).

## Live links

| What | Link |
|---|---|
| Repository | https://github.com/susil-dev/CropCycle (private; judges are given access) |
| **App (read-only live snapshot)** | https://cropcycle-app.netlify.app: the real dashboard and database from the paid run; receipt links are checked live on the node; buttons that would plan or pay are disabled (rebuild: `node apps/cropcycle/scripts/build-snapshot.mjs`) |
| Demo video (4:04, narrated) | https://drive.google.com/drive/folders/1xNe19wod1ZBI5dyHn7LX2wT3wzl1uIoF?usp=sharing |
| Our miner, CropCycle Farm Signals | https://cropcycle-miner.netlify.app (YAML: https://cropcycle-miner.netlify.app/miner.yaml) |
| Miner on chain | Registration **6308**, 5 intents. Register tx [`0xe38a7fad…2181`](https://sepolia.etherscan.io/tx/0xe38a7faddec122367aebea067078c69b6d5e0b58aa6503077be8bb0bf2ac2181). Node record: `curl http://13.237.89.59:7148/api/miners/6308` |
| Telegraph H2 node | `http://13.237.89.59:7148` (chain 11155111; contract `0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b`) |
| App wallet (burner) | [`0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd`](https://sepolia.etherscan.io/address/0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd) |
| Mission thread | https://github.com/telegraphprotocol/bounties/issues/194 |

The full interactive dashboard runs locally (`npm run serve`), on purpose: its API can spend the wallet. The hosted app link is a read-only snapshot of it.

## The three entries

| Track | Entry | Where | State (1 Dec 2026) |
|---|---|---|---|
| **Apps & Agents** | CropCycle, the farm agent | [`apps/cropcycle/`](apps/cropcycle/) | Working end to end. 55 paid Telegraph asks on 14 Nov ($0.55, x402, settled on chain): 21 answers used, 34 billed but rejected by the checks. 235 tests pass. |
| **Miners / Providers** | CropCycle Farm Signals | [`apps/cropcycle/miner/`](apps/cropcycle/miner/) | Deployed and public. Registered on chain as 6308 with `WEATHER_FORECAST_GENERAL`, `STORM_ALERT_GENERAL`, `NEWS_SEARCH_GENERAL`, `WEATHER_CHECK_TEMPERATURE`, `WEATHER_FORECAST_VERIFY_GENERAL`. Every answer names the place it resolved to. |
| **Evaluators** | Failure-mode evaluation pairs | [`apps/cropcycle/evalpool/`](apps/cropcycle/evalpool/) | 199 rows on six intents (12 Nov), plus 26 `NEWS_SEARCH_GENERAL` and 60 `WEATHER_FORECAST_VERIFY_GENERAL` rows (1 Dec). All accepted by the node. |

Disclosure: CropCycle is its own miner's first buyer, and some of the evaluation material covers intents that miner serves. [`MINER_AND_EVALUATOR.md`](apps/cropcycle/docs/MINER_AND_EVALUATOR.md) says how that is kept honest.

## How it works

```text
 farmer / CLI / dashboard
          │
   stage: plan · monitor · sell          (src/stages/)
          │  needs a value
          ▼
   buy(intent, params)                    (src/gateway.ts)
     reuse a recent answer? ──► quote (free) ──► pay ~$0.01 (escrow or x402)
     ──► check every field + sanity ──► if it fails: labelled free fallback
     ──► one ledger row, always (SQLite `asks` table)
          │
   rules, not a model, decide             (src/engine/: crop scores, alerts, verdicts)
```

| Stage | What the farmer gets | Telegraph intents it buys |
|---|---|---|
| 1. Plan | Ranked main and intermediary crops for the place and season, with the reason for each score | forecast, storm, air quality, satellite, pest news, seasonal outlook |
| 2. Monitor | Daily weather record, storm/frost/heat/air alerts, growth stage from degree days, leaf-photo diagnosis | observed temperature, forecast, storm, air quality, news, image caption |
| 3. Sell | Export markets ranked by what reaches the farmer, against selling at home | web search (prices), currency, freight, port congestion, delay risk |

Local rule data: 49 crops (FAO ECOCROP), 29 rotation rules, 70 disease rules with remedies, 24 export markets. A language model only ever rewords an explanation.

**Payment:** since 17 Nov 2026 the node offers x402 only on Base Sepolia and Solana, so on Ethereum Sepolia the app pays by escrow (2 test USDC deposited). The 14 Nov paid run used x402.

## Run it

Needs Node 22.5 or newer. No API keys and no wallet are needed to try it: every request is still quoted on Telegraph for free, and values come from labelled public fallbacks.

```bash
cd apps/cropcycle
npm install
npm run cc -- farm demo        # Punjab (India), Iowa (USA), Nakuru (Kenya)
npm run cc -- plan 1           # crop plan for Punjab
npm run serve                  # dashboard at http://localhost:8787
npm test                       # 235 tests
```

To pay Telegraph for real (a burner key, Sepolia ETH for gas, test USDC, escrow), follow [`docs/TUTORIAL.md`](apps/cropcycle/docs/TUTORIAL.md). The spend cap is `MAX_SPEND_USD`, $1 by default.

Check a paid receipt yourself: `curl http://13.237.89.59:7148/engine/v1/signal/0x822f14b3158332d6406267f964c1fea46b200fd267eece842af1665d820e25e0` returns our wallet, the miner, the intent and the settlement tx for ledger row 111.

Try the miner: `curl "https://cropcycle-miner.netlify.app/v1/verify?location=Kerman,%20California&date=2025-06-14"`.

## Document map

| Read this | For |
|---|---|
| [`apps/cropcycle/STATUS.md`](apps/cropcycle/STATUS.md) | **Start here as an agent.** Current state, rules, secrets, file map, commands, miner section (16) |
| [`apps/cropcycle/README.md`](apps/cropcycle/README.md) | The app in detail |
| [`apps/cropcycle/docs/TUTORIAL.md`](apps/cropcycle/docs/TUTORIAL.md) | Step by step: run, fund, pay, verify a receipt |
| [`apps/cropcycle/docs/EVIDENCE.md`](apps/cropcycle/docs/EVIDENCE.md) | What actually ran and was paid: receipts, transactions, per-intent results, uploads |
| [`apps/cropcycle/docs/SUBMISSION.md`](apps/cropcycle/docs/SUBMISSION.md) | Submission-form answers: five commercial questions, unit economics, video script, checklist |
| [`apps/cropcycle/docs/MINER_AND_EVALUATOR.md`](apps/cropcycle/docs/MINER_AND_EVALUATOR.md) | Miners and Evaluators entries: research, design, failure-mode taxonomy, upload results |
| [`apps/cropcycle/docs/DECISIONS.md`](apps/cropcycle/docs/DECISIONS.md) and [`docs/decisions/`](apps/cropcycle/docs/decisions/) | Why each stage works the way it does (plan, monitor, sell, data, evaluator) |
| [`apps/cropcycle/docs/BUILD_BRIEF.md`](apps/cropcycle/docs/BUILD_BRIEF.md) | The original brief and what judges do with a submission |
| [`apps/cropcycle/docs/research/anjoman-findings.md`](apps/cropcycle/docs/research/anjoman-findings.md) | H2 rules, rubrics and deadlines, quoted from the official pages |
| [`apps/cropcycle/intents/`](apps/cropcycle/intents/) | Five new farm intents we proposed (specs) |
| [`apps/cropcycle/docs/explainer/index.html`](apps/cropcycle/docs/explainer/index.html) | Animated explainer with a glossary (open in a browser) |
| [`scoring/`](scoring/) | Rubrics for all three tracks, the miner scorecard script, and round-by-round judge reports ([latest](scoring/reports/2026-12-01-cropcycle/report.md): 46/100, technical 26/35) |
| [`.claude/agents/`](.claude/agents/) | `hackathon-scorer` (strict judge) and `codebase-updater` (fixes its findings) |
| [`docs/`](docs/) | Background: how the Telegraph protocol works, the intent and miner catalogue, the opportunity research |
| [`experiments/telegraph-sample/`](experiments/telegraph-sample/) | An early minimal Telegraph client, kept for reference |

## Repository layout

```text
apps/cropcycle/
  src/            the app: gateway (buy), telegraph client, stages, engine rules, fallbacks, CLI, server
  public/         the local dashboard
  miner/          CropCycle Farm Signals: core.ts, records.ts, Netlify functions, public/miner.yaml
  evalpool/       evaluation pairs, truth sources, cached source data, upload log
  scripts/        evalpool builders and upload, miner stage/register, intent proposals
  test/           235 node:test tests
  evidence/       ledger exports (paid run 14 Nov, unpaid run 12 Nov)
  data/           local SQLite database (gitignored)
scoring/          rubrics, scorecard, judge reports
docs/             Telegraph background notes
```

## Known limitations

- Many farm intents have weak miners: 34 of 55 paid answers failed the checks (missing fields, or off-topic providers).
- Sell: no usable destination prices yet, so it usually falls back to selling at home.
- The five intent proposals from 14 Nov went to a retired contract. A re-send is ready but not sent.
- New miners are routed traffic only after the network's epoch scoring ranks them. Until then the app asks its own miner directly.
- No independent users or buyers yet.

## Rules for agents

1. Read `apps/cropcycle/STATUS.md` §3 before changing code: all outside data goes through `buy()`, every call writes a ledger row, rules decide (not models), never pay twice, and the spend cap is hard.
2. **Secrets:** the burner key is in `apps/cropcycle/.env` (gitignored). Never print or commit it. Deploy the miner only through `npm run miner:stage` (it refuses anything secret-looking).
3. **Owner-only actions:** anything that signs or spends (`--send`, uploads, deploys, proposals). Ask first.
4. **The miner is already registered (6308).** Never run `miner:register -- --send` again: it would register a duplicate. After a YAML change, deploy, then `npm run miner:register -- --update 6308`.
5. **`npm run serve` runs a daily check on start** that writes to whatever database it opens. Use `CROPCYCLE_DB=<copy>` for experiments.
6. **The repository stays private** unless the owner says otherwise.
7. Trust the live node over the docs: for example, the node reports a 3-contributor minimum for evaluation pools where older docs say 5.

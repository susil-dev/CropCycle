# Telegraph Protocol: How It Works

This explains how Telegraph works underneath, for anyone building on it during Season II (H2). It is drawn from Telegraph's own repos and from the live H2 node, queried on 2026-11-08. The hackathon rules and the build plan are in [the opportunity research doc](Telegraph%20Hackathon%20Season%20II_%20Opportunity%20Research%20and%20Build%20Plan.md).

> **Not checked:** `hackathon.telegraphprotocol.com/rules` and `telegraphprotocol.com` could not be loaded from this machine, so nothing here about rules or prizes was checked again.

## In one line

Telegraph is a **paid marketplace for AI and data answers**. An agent asks a question and pays about $0.01 in USDC. The network routes the question to whichever provider ("miner") ranks best for that kind of question. A separate group of validators keeps grading miners, and those grades decide future routing. Good answers win traffic, and traffic is the only thing miners are paid for.

## Intents

Every request is described by an **Intent**: a named question type with a fixed contract. For example, `CRYPTO_PRICE_USD` takes `{"symbol":"BTC"}` and always returns `{"price_usd": …}`, whichever miner answered.

- **Families.** Intents belong to families named by a prefix. `FX_NOW` is a prefix; `FX_NOW_EUR` and `FX_NOW_CAD` are intents. Miners register for intents, never for prefixes.
- **Kinds.** Each family has a kind, which decides how answers are graded:
  - **Deterministic:** one right answer, compared with a reference value within a tolerance.
  - **Judgment:** open-ended, graded by a model.
  - **Hybrid:** a checked part and a judged part, combined by a fusion rule.
- **Schema.** Each intent publishes a request schema (`request.params`), a response format (`response.fields`), and, where it can run on-chain, an `onchain` layout. Read them with `GET /engine/v1/intents/{intent}`.
- **Own market.** Each intent has its own miners and its own leaderboard.
- **New intents.** Anyone can propose an intent under an existing prefix, with a $1 MACHINA bond that is returned. The admin approves or rejects it. Bounties use only intents that already exist.

## The four roles

| Role | What they do | How they earn |
|---|---|---|
| **Agent** (app builder) | Asks questions and pays USDC per request. No registration needed. | — |
| **Miner** | Wraps any API or model in a YAML file, registers on-chain, and answers routed requests. The bond is $1 in MACHINA for the first intent, then $0.10 each up to 9, then $0.07; it is returned on deregistration. | 98% of what agents pay, swapped into MACHINA. Miners get **no** token emissions. |
| **Validator** | Grades miners each epoch and signs the epoch's state jointly. The active set is the top 64 by stake. | 25% of MACHINA emissions |
| **Evaluator** | Builds the scoring module for a family, or uploads evaluation material: questions with a better and a worse answer, and "truth source" APIs. | 50% of emissions. For each intent, 30% goes to the scoring module's author and 70% to the people whose material was used. |

The other 25% of emissions goes to the Treasury. Holders can also delegate MACHINA to a validator and share its emissions.

## What happens to a request

1. **Match.** A plain-language `query` is classified into an Intent. Alternatively, you send `intent` + `params` yourself.
2. **Validate.** The params are checked against the schema **before payment**. A bad request gets `400 invalid_params` and costs nothing.
3. **Quote.** The node replies `402 Payment Required`, with the price in the `PAYMENT-REQUIRED` header (base64 JSON).
4. **Pay.** One of two ways:
   - **x402 (`exact`):** sign a USDC transfer (EIP-3009) and retry with a `PAYMENT-SIGNATURE` header. It settles on-chain through the facilitator.
   - **Escrow:** deposit USDC into the Diamond once, then send each request with a `personal_sign` message in `X-PAYMENT`. Payments settle in one batch per epoch, with no transaction per request.
5. **Route.** The miner is chosen by leaderboard rank: 70% of traffic to #1, 20% to #2, 10% to #3. New miners share 5% for their first 7 days. A fallback miner is lined up.
6. **Call and shape.** The node builds the miner's own API call, from the miner's YAML or its `intent_mapping`, and reads the answer into the intent's response format.
7. **Bill.** The delivery is recorded and charged at the end of the epoch.

What you get back: `result` (in the intent's shape), `field_status` per field (`ok`, `missing`, `rejected`, `unavailable`), `signal_hash`, `cost_usd`, and a receipt in `X-TELEGRAPH-RECEIPT` (x402) or `X-PAYMENT-RESPONSE` (escrow).

**What gets refunded:**
- If you paid and the miner then failed, the money is credited to your escrow balance and you are not charged.
- A miner that returns `200` with an error message inside its answer **counts as delivered**, so you pay. Check `field_status` before trusting a result.

**Verifying a call:**
- `GET /engine/v1/signal/{hash}` returns the data behind a call, so you can recompute the hash yourself.
- To reconcile charges, use `receipt_hash`, not `tx_hash`. The facilitator batches several payments into one transaction.
- Once the epoch's block is recorded, `GET /v1/blocks/{epochId}/deliveries/{receiptHash}` returns a Merkle proof that the call was billed in that epoch.

## How quality is enforced

- **Truth sources (deterministic intents).** Contributors upload public, key-less APIs to the Evaluation Pool. Each epoch the node calls up to 3 of them and takes the median as the reference value. **An intent with no truth source is not ranked**, and its miners keep whatever rank they had before.
- **Evaluator adapters (judgment and hybrid intents).** An adapter is a small set of add-on weights (a LoRA delta of at most rank 16) for one shared model, `modernbert-base-lora16-v1`. Every validator runs it, so every validator gets the same score. Deterministic intents use comparator WASM modules instead. The old `rank_answer` modules are no longer accepted.
- **Scoring modules compete.** Anyone can register a challenger. It replaces the current module only if it beats it on 30 hidden test pairs, by at least 2 points and with a win rate of at least 70%. Registering costs a $5 MACHINA bond.
- **Spot checks.** About once an hour per intent, at random times. They test only whether a miner responds. Consecutive failures remove the miner from routing for that intent straight away. Answer quality affects only the epoch ranking.
- **Settlement.** Scoring is done off-chain. Validators sign the epoch's state together (BLS signatures; `floor(2n/3)+1` must sign). One transaction to the Diamond commits a single fingerprint (the state root) of the scores, leaderboard, earnings and deliveries.

## How the money works

- **Price.** Each miner sets a floor price (`min_price_usdc`). The price you pay is that floor × a demand multiplier, based on how many requests the intent got in the last 24 hours:

  | Requests in the last 24 hours | Multiplier |
  |---|---|
  | under 1,000 | 1.0× |
  | 1,000+ | 1.5× |
  | 10,000+ | 2.5× |
  | 100,000+ | 5.0× |
  | 1,000,000+ | 10.0× |

  On-chain jobs use a single base price (`jobBasePrice`, 1 USDC on testnet) instead.
- **Fee.** The protocol takes 2%. The other 98% is swapped into MACHINA on Uniswap in spaced, price-limited batches, and the miner claims it.
- **MACHINA supply.** Capped at 21M, with 7,200 emitted per day. Emission halves every 4 years, and there was no pre-mine.

## Ways to consume

| Path | Who picks the miner | Payment | Best for |
|---|---|---|---|
| `POST /engine/v1/ask` | The node's router | x402 or escrow | The default |
| `POST /engine/v1/ask/{minerId}` | You | x402 or escrow | Pinning a miner. The node refuses with a free `422` if it predicts failure. |
| MCP server (`telegraph-mcp`) | The node's router | Escrow first, x402 as backup | AI agents with no crypto code |
| WebSocket `ask` / `subscribe` | Router, or pushed | From escrow (at least $1) | Streams |
| ERC-8183 on-chain job | The protocol, by intent | `jobBasePrice` | Smart contracts that receive the answer in a callback |
| Daemon feed | n/a | Free to read | Reading answers the network generated on its own schedule |

These discovery endpoints are free: `/engine/v1/intents`, `/engine/v1/intents/{i}/miners`, `/api/miners?intent=&status=active`, `/leaderboard/miners`, `/api/epoch`.

## Testnet settings (H2)

| Item | Value |
|---|---|
| Chain | Ethereum Sepolia (chain id `11155111`). Not Base Sepolia. |
| Diamond (every call goes here) | `0x3624EB012B5E998BB57B6bE6C9Cfc9c4bc5eb99b` |
| Test USDC | `0xcc194e1a843B658526D0D5C431f670028582Ae17`. Anyone can mint it with `mint(address,uint256)`. |
| MACHINA | `0xd68305cA83C7AF42A4F720144E7416fB53F8AaF4` |
| Public RPC | `https://ethereum-sepolia-rpc.publicnode.com` |
| Node | `http://13.237.89.59:7148` (works). The docs' `devnode.telegraphprotocol.com` timed out from this machine. |
| x402 facilitator | `https://facilitator.x402.rs` |

## Where the hackathon fits

Apps build for **missions**. Miners and evaluators build for **Intents**. Each of the 15 missions is a list of intents an app in that area would combine. Any logic specific to one mission (a curtailment decision, for example) stays in the app and does not become an intent. The bounties board (`telegraphprotocol/bounties`) lists whatever stops an app's paid request from working. Its CLI shows the mission-to-intent map: `./tb map` and `./tb mission <slug>`.

H2 counts an app as working when: **a machine requests intelligence → Telegraph routes it to ranked supply → the paid request and its receipt are visible → the machine uses the result → the workflow continues.**

## Live node findings (2026-11-08)

1. **Intent names are different on the live node.** The catalogue names exist there only as `_GENERAL` intents: `GRID_POWER_PRICE_GENERAL` (26 miners), `MINING_HASHPRICE_VERIFY_GENERAL` (27), `WEATHER_FORECAST_VERIFY_GENERAL` (23), `MACRO_ECONOMIC_INDICATOR_GENERAL` (30), `DATACENTER_TELEMETRY_VERIFY_GENERAL` (12). All 136 live intents have at least one miner. 71 are ranked.
2. **Grid power is not ranked.** `GRID_POWER_PRICE_GENERAL` has no leaderboard, so routing can pick any of its miners. Its scored field is `lmp_usd_per_mwh`, described as a **CAISO** day-ahead price, while CurtailDesk targets ERCOT. Hashprice and weather-verify are ranked, with top scores around 0.99.
3. **Epochs are 3 hours on this node**, not the 1 hour the docs state.
4. **Requests are public.** Questions appear in the Daemon feed, and the signal lookup shows the wallet that paid. Keep private data out of queries.
5. **Two plan claims are out of date.** Judgment scoring now uses add-on weights for the shared model, not WASM. Routing is lost after failed liveness spot checks; the docs do not describe a "20% score drop" rule.
6. **Known defects may still be live.** The PR #49 audit was **closed without merging**. The defects it lists:
   - `/ask/<slug>` quotes a price, then returns 404 (use the YAML id instead);
   - one miner shows three different ids across receipt, reply and signal lookup;
   - unranked intents can be routed to dead miners;
   - the public validator returns 404;
   - Cloudflare blocks Python's urllib;
   - `FX_NOW_EUR` answers are inverted.

## Sources

- Protocol docs: https://github.com/telegraphprotocol/telegraph-docs (`protocol/`, `using/`, `miners/`, `scoring/`)
- MCP server: https://github.com/telegraphprotocol/telegraph-mcp (`docs/architecture.md`)
- Bounties, missions, intent catalogue: https://github.com/telegraphprotocol/bounties (`docs/H2.md`, `docs/MISSIONS.md`, `docs/NETWORK_MAP.md`)
- Docs audit: https://github.com/telegraphprotocol/telegraph-docs/pull/49
- Live node: `http://13.237.89.59:7148` (`/engine/v1/intents`, `/leaderboard/miners`, `/api/miners`, `/api/epoch`), queried 2026-11-08

# Rubric: Miners / Providers track (Telegraph H2), and how miners are scored for apps

Sources:
- Track weights come from the H2 rules client bundle and are summarised in `apps/cropcycle/docs/research/anjoman-findings.md` §2.2: "Miners = 35 independently evaluated quality (min 24), 15 reliability, 10 Intent coverage/enablement, 10 verified H2 mission-app consumption, 5 cost/latency, 5 integration/docs, 20 growth." The same gates as Apps apply (§2.3), with "a callable Provider service" in place of an app.
- Protocol scoring parameters come from `telegraphprotocol/telegraph-docs`: `protocol/how-it-works.md`, `protocol/addresses-and-params.md`, `miners/miner-overview.md` and `scoring/build-a-scoring-module.md`.

## How the network itself scores a miner (the input to "independently evaluated quality")

| Parameter | Value |
|---|---|
| Epoch | 3 h on testnet. The ranking is recomputed each epoch from that epoch's evaluation. |
| Deterministic intents | The node's built-in checker compares the miner's value with the **median of up to 3 truth sources** within the intent's tolerance. No truth source means the intent is not ranked, and miners keep their old rank. |
| Judgment intents | An evaluator adapter (LoRA ≤ rank 16 on `modernbert-base-lora16-v1`) scores each answer to Evaluation Pool questions. A pool needs 5 contributors before it is used. |
| Hybrid | Checker score fused with adapter score by the intent's rule. |
| Local score | 0–1 per validator. The leaderboard shows the agreed score and rank. |
| Spot checks | About once per intent per hour, at random times. **Liveness only** (any non-empty answer passes). Consecutive failures trigger a routing revocation until the next epoch. |
| Disqualification | No usable answer to epoch scoring in 2 epochs in a row (timeout or non-2xx). Lasts until `requalifyMiner` or `updateMiner`. |
| Routing | By eligible ranking, availability and fallback. No fixed share is promised. Older docs said 70/20/10 across the top 3. |
| Price | $0.01 per ask (`min_price_usdc` 10000 in 6-decimal units). |

## Miner scorecard used here (`scoring/score-miners.mjs`)

This is per miner, per intent. It covers the 75 points that can be measured from the node and the app's ledger. Integration/docs (5) and growth (20) need a human judge.

| Part | Max | Formula |
|---|---:|---|
| Quality | 35 | 35 × network score. With ≥ 3 of the app's own paid checks: 35 × (0.7·network + 0.3·app pass rate). An unranked intent uses the app pass rate alone. **Minimum 24.** |
| Reliability | 15 | 5 if registered `active`, plus 5 if ranked in the current epoch, plus 5 × the share of the app's paid asks that came back non-empty (2.5 if never observed). |
| Coverage / enablement | 10 | 5 × min(1, intents ranked on ÷ 10), plus 5 if it holds a routed top-3 slot on this intent. |
| Mission-app consumption | 10 | 10 × min(1, usable paid answers the app consumed ÷ 5). |
| Cost / latency | 5 | 2.5 × (price ≤ $0.01), plus 2.5 × latency factor (median ≤ 3 s full, ≥ 20 s zero). Unobserved = half. |

### Per-intent routing verdict for the app

| Verdict | Rule |
|---|---|
| `NO_SUPPLY` | No active miner lists the intent and the app never got an answer. Asking is wasted. Fix the name or propose the intent. |
| `SKIP_PAID` | ≥ 3 paid asks with 0 usable, or top network score < 0.25 and app pass rate < 30%. Go straight to the fallback, and record a quote so the ledger shows the decision. |
| `PAY` | Top network score ≥ 0.5 and app pass rate ≥ 60% (or not yet observed). |
| `PROBE` | Anything else, including unranked intents with good observed answers. Pay a small sampled share and re-score. |

### Reading a rejected answer (do not blame the miner by default)
Before you mark a miner bad, classify each rejection reason from the ledger:
- **miner fault:** off-topic provider (e.g. a space-news search for pest news), empty or `unavailable` fields, a wrong value against the truth.
- **app fault:** the answer was usable but the app's parser or schema check refused it (for example, "came back raw, not in the intent's shape" when the raw text holds the value). H2 docs: "Telegraph does not impose one universal response schema on Provider-native outputs … Apps or adapters may normalize outputs." Report these as app findings.
- **network fault:** an unranked intent routed to a dead or off-topic miner, or id mismatches. Document these; they count as mainnet-readiness evidence when the app handles them.

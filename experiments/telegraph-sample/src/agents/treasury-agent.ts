// Rule-based agent: no LLM. It shows the H2 "working app" loop end to end:
//   a machine requests intelligence -> Telegraph routes it to ranked miners ->
//   the paid request and its receipt are visible -> the machine uses the result ->
//   the workflow continues (here: a REBALANCE / HOLD / WAIT decision).
//
// The agent holds a small BTC/ETH treasury with a 60/40 target. It buys three
// intents in parallel: the BTC price, the ETH price and Ethereum gas, then
// decides whether to rebalance now.

import { Telegraph, fieldsOk, type AskRequest, type AskResult } from "../telegraph.js";

const HOLDINGS = { BTC: 0.5, ETH: 8 }; // what the treasury holds
const TARGET_BTC_SHARE = 0.6; // 60% BTC / 40% ETH by value
const DRIFT_THRESHOLD = 0.05; // rebalance when BTC share is off by more than 5 points
const MAX_FEE_USD = 2.0; // and only when an ETH transfer costs less than this

// The intelligence the agent needs, as canonical intent + params requests.
const PLAN: Record<string, AskRequest & { fields: string[] }> = {
  btc: { intent: "CRYPTO_PRICE_USD", params: { symbol: "BTC" }, fields: ["price_usd"] },
  eth: { intent: "CRYPTO_PRICE_USD", params: { symbol: "ETH" }, fields: ["price_usd"] },
  gas: { intent: "GAS_PRICE_GENERAL", params: { chain: "ethereum" }, fields: ["transfer_fee_usd"] },
};

export interface Decision {
  action: "REBALANCE" | "HOLD" | "WAIT" | "ABSTAIN";
  reason: string;
  btcShare?: number;
  trade?: string;
}

// The agent's brain: pure function from purchased signals to a decision.
export function decide(signals: { btc: number; eth: number; feeUsd: number }): Decision {
  const btcValue = HOLDINGS.BTC * signals.btc;
  const ethValue = HOLDINGS.ETH * signals.eth;
  const total = btcValue + ethValue;
  const btcShare = btcValue / total;
  const drift = btcShare - TARGET_BTC_SHARE;

  if (Math.abs(drift) <= DRIFT_THRESHOLD) {
    return { action: "HOLD", btcShare, reason: `BTC share ${pct(btcShare)} is within ${pct(DRIFT_THRESHOLD)} of target ${pct(TARGET_BTC_SHARE)}` };
  }
  const usdToMove = Math.abs(drift) * total;
  const trade =
    drift > 0
      ? `sell ${(usdToMove / signals.btc).toFixed(4)} BTC -> buy ${(usdToMove / signals.eth).toFixed(3)} ETH (~$${usdToMove.toFixed(0)})`
      : `sell ${(usdToMove / signals.eth).toFixed(3)} ETH -> buy ${(usdToMove / signals.btc).toFixed(4)} BTC (~$${usdToMove.toFixed(0)})`;
  if (signals.feeUsd > MAX_FEE_USD) {
    return { action: "WAIT", btcShare, trade, reason: `drift ${pct(drift)} but gas is expensive ($${signals.feeUsd.toFixed(2)} > $${MAX_FEE_USD})` };
  }
  return { action: "REBALANCE", btcShare, trade, reason: `drift ${pct(drift)} and gas is cheap ($${signals.feeUsd.toFixed(2)})` };
}

export async function runTreasuryAgent(tg: Telegraph) {
  console.log(`Treasury agent | node ${tg.baseUrl}`);
  console.log(`holdings ${HOLDINGS.BTC} BTC + ${HOLDINGS.ETH} ETH, target ${pct(TARGET_BTC_SHARE)} BTC\n`);

  // Step 1 (free): validate params and get a price for every request.
  const quotes = await Promise.all(Object.entries(PLAN).map(async ([k, r]) => [k, await tg.quote(r)] as const));
  let total = 0;
  for (const [k, q] of quotes) {
    total += q.priceUsd;
    console.log(`quote  ${k.padEnd(4)} ${PLAN[k].intent} ${JSON.stringify(PLAN[k].params)}  $${q.priceUsd}  [${q.schemes.join(", ")}]`);
  }
  console.log(`plan cost $${total.toFixed(4)}\n`);

  if (!tg.canPay) {
    console.log("Dry run: no PRIVATE_KEY, so nothing was paid. Set up a wallet (README) to run the paid flow.");
    return;
  }

  // Step 2 (paid): buy the three signals in parallel.
  const entries = await Promise.all(
    Object.entries(PLAN).map(async ([k, { fields, ...req }]) => {
      try {
        return [k, await tg.ask(req)] as const;
      } catch (e) {
        console.log(`ask    ${k.padEnd(4)} FAILED: ${(e as Error).message}`);
        return [k, null] as const;
      }
    }),
  );
  const results = Object.fromEntries(entries) as Record<string, AskResult | null>;
  for (const [k, r] of entries) if (r) printDelivery(k, r);

  // Step 3: hand the signals to the agent, but only if they are trustworthy.
  const bad = Object.keys(PLAN).filter((k) => !results[k] || !fieldsOk(results[k]!, PLAN[k].fields));
  let decision: Decision;
  if (bad.length) {
    decision = { action: "ABSTAIN", reason: `unusable signals: ${bad.join(", ")} (failed, or field_status not ok)` };
  } else {
    decision = decide({
      btc: Number(results.btc!.result.price_usd),
      eth: Number(results.eth!.result.price_usd),
      feeUsd: Number(results.gas!.result.transfer_fee_usd),
    });
  }

  console.log(`\nDECISION  ${decision.action}`);
  console.log(`reason    ${decision.reason}`);
  if (decision.btcShare != null) console.log(`btc share ${pct(decision.btcShare)}`);
  if (decision.trade) console.log(`trade     ${decision.trade}`);
  console.log(`spent     $${tg.spentUsd.toFixed(4)}`);
}

function printDelivery(key: string, r: AskResult) {
  console.log(`ask    ${key.padEnd(4)} ${JSON.stringify(r.result)}  status=${JSON.stringify(r.field_status)}`);
  console.log(`       miner=${r.miner_name} (${r.miner_id}) rail=${r.rail} cost=$${r.cost_usd}`);
  if (r.receipt) console.log(`       receipt=${r.receipt.receipt_hash} epoch=${r.receipt.epoch_id}${r.receipt.tx_hash ? ` tx=${r.receipt.tx_hash}` : ""}`);
  if (r.signal_hash) console.log(`       signal=${r.signal_hash}`);
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

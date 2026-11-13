// Entry point: npm run tg -- <command> [args]

import { Telegraph, TelegraphError } from "./telegraph.js";
import { newWallet, walletStatus, mintUsdc, depositEscrow } from "./wallet.js";
import { runTreasuryAgent } from "./agents/treasury-agent.js";
import { runClaudeAgent } from "./agents/claude-agent.js";

const HELP = `Telegraph sample app

Discovery (free)
  intents [filter]                 list intents, optionally filtered by a word
  intent <INTENT>                  show an intent's params, response fields and top miners
  epoch                            current epoch on the node

Asking
  quote <INTENT> '<params json>'   validate params and get the price (free)
  ask   <INTENT> '<params json>'   pay and print result + receipt
  ask-q "<plain question>"         let the node classify the question (paid)
  signal <hash>                    look up the data behind a call (free)

Agents
  agent treasury                   rule-based agent: 3 intents -> REBALANCE/HOLD/WAIT
  agent claude "<task>"            Claude picks intents, asks them, answers the task

Wallet (Ethereum Sepolia)
  wallet new                       generate a burner key for .env
  wallet status                    ETH, test USDC and escrow balances
  wallet mint <usdc>               mint test USDC to yourself
  wallet deposit <usdc>            approve + deposit USDC into escrow

Examples
  npm run tg -- intents weather
  npm run tg -- quote CRYPTO_PRICE_USD '{"symbol":"BTC"}'
  npm run tg -- agent claude "Is it warmer in Sydney or London right now?"`;

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const tg = new Telegraph();

  switch (cmd) {
    case "intents": {
      const filter = args[0]?.toLowerCase();
      const list = (await tg.listIntents()).filter(
        (i) => !filter || i.intent_id.toLowerCase().includes(filter) || i.description.toLowerCase().includes(filter),
      );
      for (const i of list) console.log(`${i.intent_id.padEnd(42)} ${String(i.miner_count).padStart(3)} miners`);
      console.log(`\n${list.length} intents`);
      break;
    }
    case "intent": {
      const id = need(args[0], "intent id");
      const [d, board] = await Promise.all([tg.getIntent(id), tg.leaderboard(id)]);
      console.log(`${d.intent_id}  class=${d.class}  miners=${d.miner_count}`);
      console.log("\nparams:");
      for (const p of d.request?.params ?? [])
        console.log(`  ${p.name}: ${p.type}${p.required ? " (required)" : ""}${p.allowed ? ` one of ${p.allowed.join("|")}` : ""}  ${p.description ?? ""}`);
      console.log("\nresponse fields:");
      for (const f of d.response?.fields ?? [])
        console.log(`  ${f.name}: ${f.type}${f.unit ? ` [${f.unit}]` : ""}${f.scored ? " (scored)" : ""}  ${f.description ?? ""}`);
      console.log(board.length ? "\nleaderboard (top 3 get 70/20/10% of traffic):" : "\nnot ranked: routing may pick any miner");
      for (const m of board.slice(0, 5)) console.log(`  #${m.rank} ${m.miner_slug}  score=${m.score}`);
      break;
    }
    case "epoch":
      console.log(await tg.epoch());
      break;
    case "quote": {
      const q = await tg.quote({ intent: need(args[0], "intent id"), params: parseParams(args[1]) });
      console.log(`valid request. price $${q.priceUsd} (${q.amountUusdc} uUSDC), pay by: ${q.schemes.join(", ")}`);
      break;
    }
    case "ask":
    case "ask-q": {
      const req = cmd === "ask" ? { intent: need(args[0], "intent id"), params: parseParams(args[1]) } : { query: need(args[0], "question") };
      const r = await tg.ask(req);
      console.log(JSON.stringify({ intent: r.intent, result: r.result, field_status: r.field_status, miner: `${r.miner_name} (${r.miner_id})`, cost_usd: r.cost_usd, rail: r.rail, signal_hash: r.signal_hash }, null, 2));
      console.log("receipt:", JSON.stringify(r.receipt, null, 2));
      break;
    }
    case "signal":
      console.log(JSON.stringify(await tg.signal(need(args[0], "signal hash")), null, 2));
      break;
    case "agent": {
      if (args[0] === "treasury") await runTreasuryAgent(tg);
      else if (args[0] === "claude") await runClaudeAgent(tg, need(args[1], "task"));
      else throw new Error("agent: expected 'treasury' or 'claude \"<task>\"'");
      break;
    }
    case "wallet": {
      const sub = args[0];
      if (sub === "new") newWallet();
      else if (sub === "status") await walletStatus();
      else if (sub === "mint") await mintUsdc(need(args[1], "amount"));
      else if (sub === "deposit") await depositEscrow(need(args[1], "amount"));
      else throw new Error("wallet: expected new | status | mint <usdc> | deposit <usdc>");
      break;
    }
    default:
      console.log(HELP);
  }
}

function need(v: string | undefined, what: string): string {
  if (!v) throw new Error(`missing ${what} (run with no args for help)`);
  return v;
}

function parseParams(s: string | undefined): Record<string, unknown> {
  if (!s) return {};
  try {
    return JSON.parse(s);
  } catch {
    throw new Error(`params must be JSON, e.g. '{"symbol":"BTC"}' (got ${s})`);
  }
}

main().catch((e) => {
  console.error(`error: ${e.message}`);
  if (e instanceof TelegraphError && typeof e.body === "object") console.error(JSON.stringify(e.body, null, 2));
  process.exit(1);
});

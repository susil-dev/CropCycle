// LLM agent: Claude gets Telegraph as a set of tools. It finds the right intent,
// reads its schema, asks it (paid, under the MAX_SPEND_USD cap), and answers
// the user's task from the results, citing receipts.
//
// Without PRIVATE_KEY the ask tool only quotes, so the agent still runs end to
// end and tells you what the answer would have cost.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { Telegraph, TelegraphError } from "../telegraph.js";

const SYSTEM = `You are an agent that buys data and AI answers from the Telegraph network to complete the user's task.

How Telegraph works:
- Every request is an "intent" (a named question type with a fixed params schema and response format).
- Use find_intents to search the catalogue, then get_intent to read the exact params before asking.
- ask_intent costs real (testnet) USDC, about $0.01 per call, so only ask what the task needs and never repeat an identical ask.
- Check field_status in each answer: only fields marked "ok" are usable. If a field is missing or rejected, say so instead of guessing.
- If ask_intent reports a dry run, the request was valid and quoted but not paid; explain what you would have bought.

When you finish, give the answer, then list each paid call with its intent, miner and receipt_hash.`;

export async function runClaudeAgent(tg: Telegraph, task: string) {
  const client = new Anthropic();

  const findIntents = betaZodTool({
    name: "find_intents",
    description:
      "Search the Telegraph intent catalogue (free). Matches the keywords against intent ids and descriptions. Returns ids, miner counts and short descriptions.",
    inputSchema: z.object({
      keywords: z.array(z.string()).describe("Words to match, e.g. ['weather','temperature']"),
    }),
    run: async ({ keywords }) => {
      const all = await tg.listIntents();
      const words = keywords.map((k) => k.toLowerCase());
      const hits = all
        .filter((i) => words.some((w) => i.intent_id.toLowerCase().includes(w) || i.description.toLowerCase().includes(w)))
        .slice(0, 15)
        .map((i) => ({ intent: i.intent_id, miners: i.miner_count, description: i.description.slice(0, 200) }));
      log(`find_intents ${JSON.stringify(keywords)} -> ${hits.length} hits`);
      return JSON.stringify(hits.length ? hits : { note: "no matches; try other keywords" });
    },
  });

  const getIntent = betaZodTool({
    name: "get_intent",
    description: "Read one intent's request params and response fields (free). Always call this before ask_intent.",
    inputSchema: z.object({ intent: z.string().describe("Exact intent id, e.g. WEATHER_CHECK_TEMPERATURE") }),
    run: async ({ intent }) => {
      log(`get_intent ${intent}`);
      try {
        const d = await tg.getIntent(intent);
        return JSON.stringify({
          intent: d.intent_id,
          class: d.class,
          miners: d.miner_count,
          params: d.request?.params ?? [],
          response_fields: (d.response?.fields ?? []).map((f) => ({ name: f.name, type: f.type, unit: f.unit, description: f.description })),
        });
      } catch (e) {
        return JSON.stringify({ error: (e as Error).message });
      }
    },
  });

  const askIntent = betaZodTool({
    name: "ask_intent",
    description:
      "Ask a Telegraph intent with typed params. PAID (about $0.01). Params are validated before payment; a schema error costs nothing.",
    inputSchema: z.object({
      intent: z.string(),
      params: z.record(z.string(), z.unknown()).describe("Params exactly as get_intent lists them"),
    }),
    run: async ({ intent, params }) => {
      try {
        if (!tg.canPay) {
          const q = await tg.quote({ intent, params });
          log(`ask_intent ${intent} ${JSON.stringify(params)} -> dry run, quoted $${q.priceUsd}`);
          return JSON.stringify({ dry_run: true, valid_request: true, price_usd: q.priceUsd, note: "No wallet configured; not paid." });
        }
        const r = await tg.ask({ intent, params });
        log(`ask_intent ${intent} ${JSON.stringify(params)} -> ${JSON.stringify(r.result)} (${r.miner_name}, $${r.cost_usd})`);
        return JSON.stringify({
          result: r.result,
          field_status: r.field_status,
          miner: r.miner_name,
          cost_usd: r.cost_usd,
          receipt_hash: r.receipt?.receipt_hash,
          signal_hash: r.signal_hash,
        });
      } catch (e) {
        const body = e instanceof TelegraphError ? e.body : undefined;
        log(`ask_intent ${intent} -> error: ${(e as Error).message}`);
        return JSON.stringify({ error: (e as Error).message, details: body });
      }
    },
  });

  console.log(`Claude agent | node ${tg.baseUrl} | ${tg.canPay ? `paying, cap $${tg.maxSpendUsd}` : "dry run (no wallet)"}`);
  console.log(`task: ${task}\n`);

  const runner = client.beta.messages.toolRunner({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    max_iterations: 12,
    system: SYSTEM,
    tools: [findIntents, getIntent, askIntent],
    messages: [{ role: "user", content: task }],
    output_config: { effort: "medium" },
    // If a safety classifier declines, the API retries on a fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  });
  const final = await runner.runUntilDone();

  console.log("");
  if (final.stop_reason === "refusal") console.log("(the model declined this task)");
  for (const block of final.content) if (block.type === "text") console.log(block.text);
  console.log(`\nspent on Telegraph: $${tg.spentUsd.toFixed(4)}`);
}

const log = (s: string) => console.log(`  [tool] ${s}`);

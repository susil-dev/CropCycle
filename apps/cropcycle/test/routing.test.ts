import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { useMemoryDb } from "../src/db.js";
import { buy, rawReply, setTelegraph } from "../src/gateway.js";
import { replyNames } from "../src/stages/plan.js";
import { TelegraphError } from "../src/telegraph.js";
import { OWN_MINER, QUOTE_ONLY } from "../src/routing.js";
import { readFileSync } from "node:fs";

type Call = { intent: string; miner?: string };

function fake(onAsk: (c: Call) => Record<string, unknown>) {
  const calls: Call[] = [];
  const quotes: string[] = [];
  setTelegraph({
    canPay: true,
    spentUsd: 0,
    maxSpendUsd: 1,
    quote: async (r: { intent: string }) => {
      quotes.push(r.intent);
      return { amountUusdc: 10000, priceUsd: 0.01, schemes: ["escrow"] };
    },
    ask: async (r: { intent: string }, miner?: string) => {
      const c = { intent: r.intent, miner };
      calls.push(c);
      const result = onAsk(c);
      return {
        intent: r.intent, miner_id: miner ?? "routed", miner_name: miner ?? "routed-miner", result, result_shape: "intent",
        field_status: Object.fromEntries(Object.keys(result).map((k) => [k, "ok"])), cost_usd: 0.01, rail: "escrow",
      };
    },
  } as any);
  return { calls, quotes };
}

beforeEach(() => useMemoryDb());

test("an intent our miner serves is asked of it directly", async () => {
  const f = fake(() => ({ risk_score: 0.1, risk_level: "LOW" }));
  const b = await buy("STORM_ALERT_GENERAL", { location: "Nakuru, Kenya", window_hours: 72 }, { stage: "monitor", need: ["risk_score", "risk_level"] });
  assert.deepEqual(f.calls, [{ intent: "STORM_ALERT_GENERAL", miner: OWN_MINER }]);
  assert.equal(b.mode, "paid");
  assert.equal(b.trusted, true);
  assert.equal(b.miner_name, OWN_MINER);
});

test("a direct ask refused before payment (miner not registered) goes to the router once", async () => {
  const f = fake((c) => {
    if (c.miner) throw new TelegraphError("miner_not_found", 404, {});
    return { risk_score: 0.2, risk_level: "LOW" };
  });
  const b = await buy("STORM_ALERT_GENERAL", { location: "Nakuru, Kenya" }, { stage: "monitor", need: ["risk_score"] });
  assert.deepEqual(f.calls, [{ intent: "STORM_ALERT_GENERAL", miner: OWN_MINER }, { intent: "STORM_ALERT_GENERAL", miner: undefined }]);
  assert.equal(b.mode, "paid");
  assert.equal(b.miner_name, "routed-miner");
});

test("a timeout on a direct ask is not retried anywhere: it may have been paid", async () => {
  const f = fake(() => {
    throw new Error("The operation was aborted due to timeout");
  });
  const b = await buy("STORM_ALERT_GENERAL", { location: "Nakuru, Kenya" }, {
    stage: "monitor",
    need: ["risk_score"],
    fallback: { provider: "test", fetch: async () => ({ risk_score: 0, risk_level: "LOW" }) },
  });
  assert.equal(f.calls.length, 1);
  assert.equal(b.mode, "fallback");
});

test("a quote-only intent is quoted, never paid, and falls back", async () => {
  const f = fake(() => ({ answer: "x" }));
  const b = await buy("WEB_SEARCH_GENERAL", { query: "wheat price Rotterdam" }, {
    stage: "sell",
    need: ["answer"],
    fallback: { provider: "test", fetch: async () => ({ answer: "from fallback" }) },
  });
  assert.equal(f.calls.length, 0);
  assert.deepEqual(f.quotes, ["WEB_SEARCH_GENERAL"]);
  assert.equal(b.mode, "fallback");
  assert.match(b.note ?? "", /quote only: paid answers on this intent are not usable/);
});

test("CROPCYCLE_QUOTE_ONLY=off and CROPCYCLE_DIRECT=off restore plain routed paying", async (t) => {
  process.env.CROPCYCLE_QUOTE_ONLY = "off";
  process.env.CROPCYCLE_DIRECT = "off";
  t.after(() => {
    delete process.env.CROPCYCLE_QUOTE_ONLY;
    delete process.env.CROPCYCLE_DIRECT;
  });
  const f = fake(() => ({ answer: "x", risk_score: 0, risk_level: "LOW" }));
  await buy("WEB_SEARCH_GENERAL", { query: "q" }, { stage: "sell", need: ["answer"] });
  await buy("STORM_ALERT_GENERAL", { location: "x" }, { stage: "monitor", need: ["risk_score"] });
  assert.deepEqual(f.calls, [{ intent: "WEB_SEARCH_GENERAL", miner: undefined }, { intent: "STORM_ALERT_GENERAL", miner: undefined }]);
});

// R4-03: each quote-only reason quotes the paid run's own numbers: "N of M paid
// answers usable", M = paid rows for the intent, N = the trusted ones.
test("QUOTE_ONLY reasons match the paid ledger of 2026-11-14", () => {
  const ledger = JSON.parse(readFileSync(new URL("../evidence/ledger-paid-2026-11-14.json", import.meta.url), "utf8"));
  for (const [intent, reason] of Object.entries(QUOTE_ONLY)) {
    const m = /(\d+) of (\d+) paid answers usable/.exec(reason);
    assert.ok(m, `${intent}: ${reason}`);
    const paid = ledger.asks.filter((r: any) => r.intent === intent && r.mode === "paid");
    assert.equal(Number(m[2]), paid.length, intent);
    assert.equal(Number(m[1]), paid.filter((r: any) => r.trusted).length, intent);
  }
});

// R4-10: CHAT_COMPLETION_GENERAL answered raw with `answer` instead of `reply`
// (ledger row 154). With paying on for it, such an answer is used as the reply
// if it names the first crop; an empty one is not.
function fakeRaw(result: Record<string, unknown>) {
  setTelegraph({
    canPay: true, spentUsd: 0, maxSpendUsd: 1,
    quote: async () => ({ amountUusdc: 10000, priceUsd: 0.01, schemes: ["escrow"] }),
    ask: async (r: { intent: string }) => ({ intent: r.intent, miner_id: "154", miner_name: "TxLens", result, result_shape: "raw", cost_usd: 0.01, rail: "escrow" }),
  } as any);
}

test("a raw chat answer under `answer` is the reply when it names the first crop; an empty one is rejected", async (t) => {
  process.env.CROPCYCLE_QUOTE_ONLY = "off";
  t.after(() => delete process.env.CROPCYCLE_QUOTE_ONLY);
  const opts = { stage: "explain" as const, need: ["reply"], raw: rawReply, sanity: replyNames({ crop: "onion", name: "Onion" }) };
  fakeRaw({ answer: "The plan for Nakuru, Kenya starts with Onion, which fits the season." });
  const ok = await buy("CHAT_COMPLETION_GENERAL", { message: "m1" }, opts);
  assert.equal(ok.mode, "paid");
  assert.equal(ok.trusted, true);
  assert.match(String(ok.value.reply), /starts with Onion/);
  fakeRaw({ answer: "" });
  const empty = await buy("CHAT_COMPLETION_GENERAL", { message: "m2" }, opts);
  assert.equal(empty.trusted, false);
  fakeRaw({ answer: "Plant maize first." });
  const wrong = await buy("CHAT_COMPLETION_GENERAL", { message: "m3" }, opts);
  assert.equal(wrong.trusted, false);
  assert.match(wrong.note ?? "", /Onion/);
});

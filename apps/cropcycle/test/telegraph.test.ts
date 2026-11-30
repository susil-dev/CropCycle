// The real Telegraph client against a fake node on localhost. The other stage
// tests swap the client out; these exercise the payment code itself: the
// challenge, the escrow signature, the x402 fallback, receipts and the spend cap.
//
// The fake node mirrors the live node's 402 challenge (captured 2026-11-12) and
// verifies the escrow signature the same way the docs describe: rebuild the
// message from the template and recover the signer.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { recoverMessageAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { Telegraph, TelegraphError, fieldsOk } from "../src/telegraph.js";
import { useMemoryDb } from "../src/db.js";
import { buy, rawAqi, setTelegraph } from "../src/gateway.js";

const key = generatePrivateKey();
const wallet = privateKeyToAccount(key).address;
const DIAMOND = "0x3624eb012b5e998bb57b6be6c9cfc9c4bc5eb99b";
const TEMPLATE = `Telegraph Escrow Payment\n\nWallet: {from}\nPay To: ${DIAMOND}\nNetwork: eip155:11155111\nAmount: 10000 uUSDC\nResource: /v1/ask\nNonce: {nonce}\nValid After: {validAfter}\nValid Before: {validBefore}`;

const challenge = {
  x402Version: 2,
  error: "Payment required",
  resource: { url: "http://node/engine/v1/ask", description: "test", mimeType: "application/json" },
  accepts: [
    { scheme: "exact", network: "eip155:11155111", amount: "10000", asset: "0xcc194e1a843B658526D0D5C431f670028582Ae17", payTo: "0x3624EB012B5E998BB57B6bE6C9Cfc9c4bc5eb99b", maxTimeoutSeconds: 60, extra: { name: "USD Coin", version: "2" } },
    { scheme: "escrow", network: "eip155:11155111", amount: "10000", payTo: DIAMOND, extra: { message: TEMPLATE, resource: "/v1/ask", signWith: "personal_sign (EIP-191)" } },
  ],
};

// The live challenge since the 2026-11-17 redeploy (free quote, 2026-12-01):
// x402 only on Base Sepolia and Solana, escrow on Ethereum Sepolia.
const challengeBaseOnly = {
  ...challenge,
  accepts: [
    { scheme: "exact", network: "eip155:84532", amount: "10000", asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", payTo: "0xC0A3FB6d3F1f4B54617d29ffbdA4663Af5F96e2e", maxTimeoutSeconds: 60, extra: { name: "USDC", version: "2" } },
    challenge.accepts[1],
  ],
};
let offer: typeof challenge = challenge;

// What the fake node does on a paid request; each test sets this.
let mode: "escrow_ok" | "escrow_empty_then_x402" | "all_refused" | "missing_field" | "slow_ok" | "raw_aqi" | "raw_aqi_null" = "escrow_ok";
let delivered = 0;
let seen: { escrow: number; x402: number; unpaid: number } = { escrow: 0, x402: 0, unpaid: 0 };
const usedNonces = new Set<string>();
let server: Server;
let base = "";

before(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const send = (status: number, obj: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(obj));
    };
    const ask = JSON.parse(body || "{}");
    if (ask.params?.window_hours > 240) return send(400, { error: "invalid_params", reason: "window_hours: 9999 is outside 1 to 240" });

    const xPayment = req.headers["x-payment"] as string | undefined;
    const sig = req.headers["payment-signature"] as string | undefined;
    if (!xPayment && !sig) {
      seen.unpaid++;
      return send(402, offer, { "PAYMENT-REQUIRED": Buffer.from(JSON.stringify(offer)).toString("base64") });
    }

    const answer = (rail: string) => {
      delivered++;
      const receipt = { receipt_hash: "0x" + String(delivered).padStart(64, "0"), rail, payer: wallet, miner: "m1", intent: ask.intent, amount_uusdc: "10000", epoch_id: 2070 };
      const header = rail === "escrow" ? "X-PAYMENT-RESPONSE" : "X-TELEGRAPH-RECEIPT";
      const hdr = { [header]: Buffer.from(JSON.stringify(receipt)).toString("base64") };
      // An intent with no response format (AIR_QUALITY_INDEX_GENERAL): the live
      // node returns the miner's JSON as-is, result_shape "raw", no field_status.
      // Shape copied from ledger row 107 of the 2026-11-14 paid run.
      if (mode === "raw_aqi" || mode === "raw_aqi_null") {
        const text = "The current air quality in Ludhiana, India is unhealthy with an AQI of about 158: PM2.5 around 99.0 ug/m3.";
        const result = mode === "raw_aqi" ? { answer: text, aqi: 158, source: "open-meteo-aqi" } : { answer: "No air-quality data for this place.", aqi: null };
        return send(200, { intent: ask.intent, miner_id: "m1", miner_name: "TestMiner", result, result_shape: "raw", cost_usd: 0.01, signal_hash: "0xabc" }, hdr);
      }
      const status = mode === "missing_field" ? { temperature_c: "missing" } : { temperature_c: "ok" };
      const result = mode === "missing_field" ? { error: "upstream timeout" } : { temperature_c: 21.5 };
      send(200, { intent: ask.intent, miner_id: "m1", miner_name: "TestMiner", result, result_shape: "intent", field_status: status, cost_usd: 0.01, signal_hash: "0xabc" }, hdr);
    };

    if (xPayment) {
      seen.escrow++;
      const env = JSON.parse(Buffer.from(xPayment, "base64").toString("utf8"));
      const a = env.payload.authorization;
      const message = TEMPLATE.replaceAll("{from}", a.from).replaceAll("{nonce}", a.nonce).replaceAll("{validAfter}", a.validAfter).replaceAll("{validBefore}", a.validBefore);
      const signer = await recoverMessageAddress({ message, signature: env.payload.signature });
      const now = Math.floor(Date.now() / 1000);
      if (signer.toLowerCase() !== wallet.toLowerCase() || a.from !== wallet.toLowerCase()) return send(401, { error: "bad signature" });
      if (usedNonces.has(a.nonce)) return send(409, { error: "nonce reused" });
      usedNonces.add(a.nonce);
      if (Number(a.validBefore) - Number(a.validAfter) > 120 || Number(a.validBefore) < now) return send(401, { error: "bad validity window" });
      if (env.scheme !== "escrow" || a.value !== "10000") return send(401, { error: "bad envelope" });
      if (mode === "escrow_empty_then_x402" || mode === "all_refused") return send(402, { error: "insufficient escrow for delivery: committed=0 + price=10000 > available=0" });
      if (mode === "slow_ok") await new Promise((r) => setTimeout(r, 40));
      return answer("escrow");
    }

    seen.x402++;
    const payload = JSON.parse(Buffer.from(sig!, "base64").toString("utf8"));
    if (mode === "all_refused") return send(402, challenge);
    // An EIP-3009 authorization from our wallet to the Diamond for the quoted amount.
    const auth = payload.payload?.authorization;
    if (!auth || auth.from.toLowerCase() !== wallet.toLowerCase() || auth.to.toLowerCase() !== DIAMOND || auth.value !== "10000" || !payload.payload.signature) return send(402, challenge);
    return answer("x402");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => new Promise<void>((r) => server.close(() => r())));

function reset(m: typeof mode, o: typeof challenge = challenge) {
  mode = m;
  offer = o;
  delivered = 0;
  seen = { escrow: 0, x402: 0, unpaid: 0 };
}

test("quote is free and reads the price from the challenge", async () => {
  reset("escrow_ok");
  const t = new Telegraph(base, key, "auto", 1);
  const q = await t.quote({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Nairobi" } });
  assert.equal(q.priceUsd, 0.01);
  assert.deepEqual(q.schemes.sort(), ["escrow", "exact"]);
  assert.equal(delivered, 0);
  assert.equal(t.spentUsd, 0);
});

test("invalid params are refused before any payment is signed", async () => {
  reset("escrow_ok");
  const t = new Telegraph(base, key, "auto", 1);
  await assert.rejects(t.ask({ intent: "STORM_ALERT_GENERAL", params: { location: "x", window_hours: 9999 } }), (e: unknown) => e instanceof TelegraphError && e.status === 400);
  assert.equal(seen.escrow + seen.x402, 0);
  assert.equal(t.spentUsd, 0);
});

test("escrow: signs the node's template, gets the answer and the receipt", async () => {
  reset("escrow_ok");
  const t = new Telegraph(base, key, "auto", 1);
  const r = await t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Nairobi" } });
  assert.equal(r.rail, "escrow");
  assert.equal(r.result.temperature_c, 21.5);
  assert.ok(fieldsOk(r, ["temperature_c"]));
  assert.equal(r.receipt?.receipt_hash, "0x" + "1".padStart(64, "0"));
  assert.equal(r.receipt?.epoch_id, 2070);
  assert.equal(t.spentUsd, 0.01);
  assert.equal(seen.x402, 0);
});

test("empty escrow falls back to x402 with an EIP-3009 authorization, and escrow is not signed again", async () => {
  reset("escrow_empty_then_x402");
  const t = new Telegraph(base, key, "auto", 1);
  const r1 = await t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Nairobi" } });
  assert.equal(r1.rail, "x402");
  assert.ok(r1.receipt?.receipt_hash);
  const r2 = await t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Lima" } });
  assert.equal(r2.rail, "x402");
  assert.equal(seen.escrow, 1); // only the first ask tried escrow
  assert.equal(t.spentUsd, 0.02);
  t.refreshFunding();
  await t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Oslo" } });
  assert.equal(seen.escrow, 2); // after a refresh it tries escrow again
});

test("unfunded wallet: both rails refused, nothing counted as spent", async () => {
  reset("all_refused");
  const t = new Telegraph(base, key, "auto", 1);
  await assert.rejects(t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Nairobi" } }), (e: unknown) => e instanceof TelegraphError && e.status === 402);
  assert.equal(t.spentUsd, 0);
  assert.equal(delivered, 0);
});

test("a billed answer with a missing field is not ok", async () => {
  reset("missing_field");
  const t = new Telegraph(base, key, "auto", 1);
  const r = await t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Nairobi" } });
  assert.equal(fieldsOk(r, ["temperature_c"]), false);
  assert.equal(t.spentUsd, 0.01); // delivered counts as billed
});

test("the spend cap holds when asks are sent in parallel", async () => {
  reset("slow_ok");
  const t = new Telegraph(base, key, "auto", 0.02);
  const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: `City ${i}` } })));
  const ok = results.filter((r) => r.status === "fulfilled");
  const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  assert.equal(ok.length, 2);
  assert.equal(delivered, 2); // the node was paid exactly twice
  assert.equal(refused.length, 6);
  assert.ok(refused.every((r) => /Budget cap/.test(String(r.reason?.message))));
  assert.equal(t.spentUsd, 0.02);
  // and it stays closed afterwards
  await assert.rejects(t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Later" } }), /Budget cap/);
});

test("a refused payment releases its reservation", async () => {
  reset("all_refused");
  const t = new Telegraph(base, key, "auto", 0.01);
  await assert.rejects(t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "A" } }));
  reset("escrow_ok");
  t.refreshFunding();
  const r = await t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "B" } });
  assert.equal(r.rail, "escrow"); // the cap of one ask is still available
});

test("without a key the client can quote but refuses to pay", async () => {
  reset("escrow_ok");
  // null, not undefined: undefined would fall back to the key in .env.
  const t = new Telegraph(base, null as unknown as undefined, "auto", 1);
  assert.equal(t.canPay, false);
  assert.equal((await t.quote({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Nairobi" } })).priceUsd, 0.01);
  await assert.rejects(t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Nairobi" } }), /No PRIVATE_KEY/);
});

// R4-02: AIR_QUALITY_INDEX_GENERAL has no response format, so every answer is
// "raw". A raw answer whose AQI can be read is used; one without is not.
async function buyAqi() {
  useMemoryDb();
  setTelegraph(new Telegraph(base, key, "auto", 1));
  try {
    return await buy("AIR_QUALITY_INDEX_GENERAL", { location: "Ludhiana, Punjab, India" }, {
      stage: "plan",
      query: "What is the current air quality index (US AQI) in Ludhiana, Punjab, India?",
      need: ["aqi"],
      raw: rawAqi,
      sanity: (v) => (Number(v.aqi) >= 0 && Number(v.aqi) <= 500 ? undefined : "aqi outside 0-500"),
      fallback: { provider: "test fallback", fetch: async () => ({ aqi: 157 }) },
    });
  } finally {
    setTelegraph(undefined);
  }
}

test("a raw air-quality answer with a readable AQI is a trusted paid answer", async () => {
  reset("raw_aqi");
  const b = await buyAqi();
  assert.equal(b.mode, "paid");
  assert.equal(b.trusted, true);
  assert.equal(b.value.aqi, 158);
  assert.equal(b.field_status?.aqi, "ok-raw");
  assert.equal(delivered, 1);
});

test("a raw air-quality answer with aqi null is billed, untrusted, and the fallback is used", async () => {
  reset("raw_aqi_null");
  const b = await buyAqi();
  assert.equal(b.mode, "fallback");
  assert.equal(b.value.aqi, 157);
  assert.match(b.note ?? "", /raw/);
});

test("rawAqi reads a numeric aqi, or the AQI in the answer text, and nothing else", () => {
  assert.deepEqual(rawAqi({ aqi: 158 }), { aqi: 158 });
  assert.deepEqual(rawAqi({ answer: "Nakuru is good with an AQI of about 50: PM2.5 around 5.3" }), { aqi: 50 });
  assert.deepEqual(rawAqi({ answer: "US AQI of 72 today" }), { aqi: 72 });
  assert.equal(rawAqi({ aqi: null, answer: "AQI of about 50" }), undefined); // the miner said it has no value
  assert.equal(rawAqi({ answer: "Air is fine today." }), undefined);
  assert.equal(rawAqi({ aqi: "high" }), undefined);
});

// R4-07: the node offers x402 only on networks this client does not sign for.
test("empty escrow and x402 only on another network: no x402 signature, and the error names the networks and escrow", async () => {
  reset("escrow_empty_then_x402", challengeBaseOnly);
  const t = new Telegraph(base, key, "auto", 1);
  await assert.rejects(t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Nairobi" } }), (e: unknown) => {
    const m = e instanceof Error ? e.message : "";
    return e instanceof TelegraphError && m.includes("eip155:84532") && /escrow/.test(m) && /wallet deposit/.test(m);
  });
  assert.equal(seen.x402, 0);
  assert.equal(delivered, 0);
  assert.equal(t.spentUsd, 0);
});

test("TELEGRAPH_PAYMENT=x402 with x402 only on another network fails before signing", async () => {
  reset("escrow_ok", challengeBaseOnly);
  const t = new Telegraph(base, key, "x402", 1);
  await assert.rejects(t.ask({ intent: "WEATHER_CHECK_TEMPERATURE", params: { location: "Nairobi" } }), /eip155:84532/);
  assert.equal(seen.x402 + seen.escrow, 0);
});

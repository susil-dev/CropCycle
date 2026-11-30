// A small Telegraph client: free discovery, free price quotes, and paid asks
// (escrow or x402), returning the answer together with its receipt.
//
// Flow of one paid ask (see telegraph-docs/using/engine-ask.md):
//   POST /engine/v1/ask {intent, params}
//     -> 400 invalid_params        (free: params checked against the schema first)
//     -> 402 + PAYMENT-REQUIRED    (the quote)
//   retry with X-PAYMENT (escrow) or PAYMENT-SIGNATURE (x402)
//     -> 200 {result, field_status, signal_hash, ...} + receipt header

import { randomBytes } from "node:crypto";
import { x402Client, x402HTTPClient, type PaymentRequirements } from "@x402/fetch";
import { ExactEvmScheme, toClientEvmSigner } from "@x402/evm";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { config, type PaymentMode } from "./config.js";

export interface IntentSummary {
  intent_id: string;
  miner_count: number;
  description: string;
}

export interface IntentParam {
  name: string;
  type: string;
  required?: boolean;
  description?: string;
  allowed?: string[];
  default?: unknown;
}

export interface IntentField {
  name: string;
  type: string;
  unit?: string;
  description?: string;
  scored?: boolean;
}

export interface IntentDetail {
  intent_id: string;
  class?: string;
  miner_count?: number;
  request?: { params?: IntentParam[] };
  response?: { fields?: IntentField[] };
}

export interface AskRequest {
  intent?: string;
  params?: Record<string, unknown>;
  query?: string;
}

export interface Quote {
  amountUusdc: number; // 10000 = $0.01
  priceUsd: number;
  schemes: string[];
}

export interface Receipt {
  receipt_hash: string;
  rail: string;
  payer: string;
  miner: string;
  intent: string;
  amount_uusdc: string;
  epoch_id: number;
  tx_hash?: string;
  [k: string]: unknown;
}

export interface AskResult {
  intent: string;
  miner_id: string;
  miner_name: string;
  result: Record<string, unknown>;
  result_shape: "intent" | "raw";
  field_status?: Record<string, "ok" | "missing" | "rejected" | "unavailable">;
  cost_usd: number;
  signal_hash?: string;
  rail: "escrow" | "x402";
  receipt?: Receipt;
}

export class TelegraphError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown) {
    super(message);
  }
}

export class Telegraph {
  readonly account?: PrivateKeyAccount;
  private x402?: x402HTTPClient;
  private spentUusdc = 0;
  // Amounts of asks being paid right now. Counted against the cap, so asks
  // sent in parallel cannot each pass the check and overrun it together.
  private reservedUusdc = 0;
  // The cap applies per UTC day: a one-off CLI run never crosses midnight, and
  // a server that runs for weeks gets a fresh allowance each day.
  private capDay = new Date().toISOString().slice(0, 10);
  private escrowEmpty = false;

  /** Networks this client signs x402 "exact" payments for. */
  readonly x402Networks = [`eip155:${config.chainId}`];

  constructor(
    readonly baseUrl = config.nodeUrl,
    privateKey = config.privateKey,
    private payment: PaymentMode = config.payment,
    readonly maxSpendUsd = config.maxSpendUsd,
  ) {
    if (privateKey) {
      this.account = privateKeyToAccount(privateKey);
      const client = x402Client.fromConfig({
        schemes: [{ network: `eip155:${config.chainId}`, client: new ExactEvmScheme(toClientEvmSigner(this.account)) }],
        // The testnet USDC is not a token the library knows, so allow it
        // explicitly, capped per payment (100000 = $0.10).
        spendControls: {
          allowedAssets: [{ network: `eip155:${config.chainId}`, asset: config.usdc, maxAmountPerPayment: "100000" }],
        },
      });
      this.x402 = new x402HTTPClient(client);
    }
  }

  get canPay() {
    return !!this.account;
  }

  get spentUsd() {
    return this.spentUusdc / 1e6;
  }

  // ---------- free discovery ----------

  async listIntents(): Promise<IntentSummary[]> {
    const body = await this.getJson("/engine/v1/intents");
    return body.intents;
  }

  async getIntent(intent: string): Promise<IntentDetail> {
    return this.getJson(`/engine/v1/intents/${encodeURIComponent(intent)}`);
  }

  async listMiners(intent: string, limit = 10): Promise<any[]> {
    return this.getJson(`/api/miners?intent=${encodeURIComponent(intent)}&status=active&limit=${limit}`);
  }

  // Leaderboard for one intent; empty when the intent is not ranked.
  async leaderboard(intent: string): Promise<{ miner_slug: string; score: number; rank: number }[]> {
    const body = await this.getJson("/leaderboard/miners");
    return body.intents?.[intent] ?? [];
  }

  async epoch(): Promise<any> {
    return this.getJson("/api/epoch");
  }

  async signal(hash: string): Promise<any> {
    return this.getJson(`/engine/v1/signal/${hash}`);
  }

  // ---------- quote (free) ----------

  // Sends the ask without payment. Bad params come back as 400 here, so this
  // also validates the request before any money moves.
  async quote(req: AskRequest): Promise<Quote> {
    const res = await this.post("/engine/v1/ask", req);
    if (res.status !== 402) throw new TelegraphError(errorText(res.body), res.status, res.body);
    const required = this.decodeChallenge(res);
    const first = required.accepts[0];
    const amount = Number(first?.amount ?? 0);
    return { amountUusdc: amount, priceUsd: amount / 1e6, schemes: required.accepts.map((a: any) => a.scheme) };
  }

  // ---------- paid ask ----------

  /** With `minerId`, a direct ask to that miner: no routing and no node-side fallback. */
  async ask(req: AskRequest, minerId?: string): Promise<AskResult> {
    if (!this.account || !this.x402) {
      throw new Error("No PRIVATE_KEY set: can quote but not pay. Run: npm run cc -- wallet new.");
    }

    const path = minerId ? `/engine/v1/ask/${encodeURIComponent(minerId)}` : "/engine/v1/ask";
    const first = await this.post(path, req);
    if (first.status !== 402) throw new TelegraphError(errorText(first.body), first.status, first.body);
    const required = this.x402.getPaymentRequiredResponse((h) => first.res.headers.get(h), first.body);

    // Every option the node offers is checked, and the dearest one is what
    // counts against the cap, whichever rail ends up paying.
    const amounts = required.accepts.map((a) => Number(a.amount));
    if (!amounts.length || amounts.some((a) => !Number.isFinite(a) || a < 0)) throw new Error("The node quoted an invalid price");
    const amount = Math.max(...amounts);
    const day = new Date().toISOString().slice(0, 10);
    if (day !== this.capDay) {
      this.capDay = day;
      this.spentUusdc = 0;
    }
    // Check and reserve in one synchronous step: there is no await between them.
    if ((this.spentUusdc + this.reservedUusdc + amount) / 1e6 > this.maxSpendUsd + 1e-9) {
      throw new Error(
        `Budget cap: this ask costs $${amount / 1e6}, already spent $${this.spentUsd}${this.reservedUusdc ? ` with $${this.reservedUusdc / 1e6} in flight` : ""}, cap MAX_SPEND_USD=$${this.maxSpendUsd} per day`,
      );
    }
    this.reservedUusdc += amount;
    try {
      return await this.pay(path, req, required);
    } finally {
      this.reservedUusdc -= amount;
    }
  }

  /** Forget that escrow was empty (e.g. after a deposit), so the next ask tries it again. */
  refreshFunding() {
    this.escrowEmpty = false;
  }

  private async pay(path: string, req: AskRequest, required: ReturnType<x402HTTPClient["getPaymentRequiredResponse"]>): Promise<AskResult> {
    // 1) escrow: a personal_sign message, settled at the epoch close
    const escrow = required.accepts.find((a) => a.scheme === "escrow");
    if (escrow && this.payment !== "x402" && !this.escrowEmpty) {
      const res = await this.post(path, req, { "X-PAYMENT": await this.escrowHeader(escrow) });
      if (res.status === 200) return this.finish(res, "escrow", Number(escrow.amount));
      const reason = errorText(res.body);
      if (res.status !== 402 || this.payment === "escrow") throw new TelegraphError(reason, res.status, res.body);
      if (reason.includes("insufficient")) this.escrowEmpty = true; // don't sign escrow again until refreshed
    }

    // 2) x402 "exact": an EIP-3009 USDC transfer, settled on-chain per call
    // Only options on a network this client signs for. Since the 2026-11-17
    // redeploy the node offers x402 only on Base Sepolia and Solana, so on
    // Ethereum Sepolia escrow is the only rail; say so instead of letting the
    // x402 library fail with a generic error.
    const offered = required.accepts.filter((a) => a.scheme === "exact");
    const exact = offered.filter((a) => this.x402Networks.includes(a.network));
    if (exact.length === 0) {
      const where = offered.length ? `the node offers x402 only on ${offered.map((a) => a.network).join(", ")}` : "the node offered no x402 option";
      throw new TelegraphError(
        `No payment this wallet can make: escrow ${!escrow ? "was not offered" : this.payment === "x402" ? "is skipped (TELEGRAPH_PAYMENT=x402)" : "is empty or was refused"}, and ${where}, while this client signs x402 for ${this.x402Networks.join(", ")}. Fund escrow: npm run cc -- wallet deposit <usdc>`,
        402,
        undefined,
      );
    }
    const amount = Number(exact[0]!.amount);
    const payload = await this.x402!.createPaymentPayload({ ...required, accepts: exact });
    const res = await this.post(path, req, this.x402!.encodePaymentSignatureHeader(payload));
    if (res.status === 402) {
      // A payment that does not verify gets a bare 402, same as no payment.
      throw new TelegraphError("x402 payment not accepted: is there test USDC in the wallet? (npm run cc -- wallet status)", 402, res.body);
    }
    if (res.status !== 200) throw new TelegraphError(errorText(res.body), res.status, res.body);
    return this.finish(res, "x402", amount);
  }

  // ---------- internals ----------

  private finish(res: HttpResult, rail: "escrow" | "x402", amount: number): AskResult {
    this.spentUusdc += amount;
    // Telegraph receipt: X-TELEGRAPH-RECEIPT on x402, X-PAYMENT-RESPONSE on escrow.
    const header =
      res.res.headers.get("X-TELEGRAPH-RECEIPT") || (rail === "escrow" ? res.res.headers.get("X-PAYMENT-RESPONSE") : null);
    const receipt = header ? safeJson(Buffer.from(header, "base64").toString("utf8")) : undefined;
    return { ...res.body, rail, receipt };
  }

  // Escrow X-PAYMENT header. Sign the node's template verbatim, with the
  // wallet lowercased, a fresh nonce, and a validity window under 2 minutes.
  private async escrowHeader(req: PaymentRequirements): Promise<string> {
    const template = String((req.extra as any)?.message || "");
    if (!template) throw new Error("escrow challenge has no message template");
    const now = Math.floor(Date.now() / 1000);
    const authorization = {
      from: this.account!.address.toLowerCase(),
      to: req.payTo,
      value: String(req.amount),
      validAfter: String(now - 10),
      validBefore: String(now + 60),
      nonce: "0x" + randomBytes(32).toString("hex"),
    };
    const message = template
      .replaceAll("{from}", authorization.from)
      .replaceAll("{nonce}", authorization.nonce)
      .replaceAll("{validAfter}", authorization.validAfter)
      .replaceAll("{validBefore}", authorization.validBefore);
    const signature = await this.account!.signMessage({ message });
    const envelope = { x402Version: 2, scheme: "escrow", network: req.network, payload: { signature, authorization } };
    return Buffer.from(JSON.stringify(envelope)).toString("base64");
  }

  private decodeChallenge(res: HttpResult): any {
    const header = res.res.headers.get("PAYMENT-REQUIRED");
    if (!header) throw new TelegraphError("402 without a PAYMENT-REQUIRED header", 402, res.body);
    return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  }

  private async getJson(path: string): Promise<any> {
    const res = await fetch(this.baseUrl + path, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    const body = await readBody(res);
    if (!res.ok) throw new TelegraphError(`GET ${path}: ${errorText(body)}`, res.status, body);
    return body;
  }

  private async post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<HttpResult> {
    const res = await fetch(this.baseUrl + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    return { res, status: res.status, body: await readBody(res) };
  }
}

interface HttpResult {
  res: Response;
  status: number;
  body: any;
}

async function readBody(res: Response): Promise<any> {
  const text = await res.text();
  return safeJson(text) ?? text;
}

function safeJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function errorText(body: any): string {
  if (typeof body === "string") return body.slice(0, 300);
  return String(body?.reason || body?.message || body?.error || JSON.stringify(body).slice(0, 300));
}

// A result is only trustworthy when every field the caller needs came back "ok".
// A miner that answers 200 with an error inside still counts as delivered.
export function fieldsOk(r: AskResult, fields: string[]): boolean {
  return r.result_shape === "intent" && fields.every((f) => r.field_status?.[f] === "ok" && r.result[f] != null);
}

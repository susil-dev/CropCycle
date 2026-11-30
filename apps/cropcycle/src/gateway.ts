// The one place CropCycle obtains outside data. Every stage calls buy().
//
// buy() tries, in order:
//   1. a recent paid answer for the same intent + params (cache, costs nothing)
//   2. a paid Telegraph ask, kept only if every needed field is marked "ok"
//   3. a free public API supplied by the caller (fallback)
// and writes one row to the `asks` ledger whichever way it went, so the
// dashboard and the evidence export show exactly what was paid for, what was
// refused and what came from a fallback.
//
// Telegraph is a beta network. These are the failures seen on the live node and
// what buy() does about each:
//   - 400 invalid_params        -> no retry (free, the request is wrong)
//   - 5xx from the node         -> retried with backoff (a failed delivery is
//                                  not billed)
//   - timeout / dropped link    -> not retried: the payment may already have
//                                  been taken, so asking again could pay twice
//   - 200 with missing fields   -> billed, recorded as untrusted, fallback used
//   - wallet has no USDC/escrow -> paying is switched off for the rest of the
//                                  run; asks are quoted (free) and fall back

import { db } from "./db.js";
import { Telegraph, TelegraphError, fieldsOk, type AskResult } from "./telegraph.js";
import type { Bought, Stage } from "./types.js";
import { directMiner, quoteOnlyReason } from "./routing.js";

export interface Fallback {
  /** Name of the free public source, e.g. "Open-Meteo". */
  provider: string;
  /** The URL that was (or will be) called, for the audit trail. */
  url?: string;
  /** Returns the value mapped into the intent's response field names. */
  fetch: () => Promise<Record<string, unknown>>;
}

export interface BuyOptions {
  farmId?: number;
  stage: Stage;
  /** Response fields that must come back "ok" for the answer to be trusted. */
  need?: string[];
  /** Extra check on a Telegraph answer (e.g. a value range). Return a reason to reject it. */
  sanity?: (value: Record<string, unknown>) => string | undefined;
  fallback?: Fallback;
  /** Reuse a trusted paid answer for the same intent + params if it is younger than this. */
  maxAgeHours?: number;
  /** Network-level retries for the paid ask. Default 2. */
  retries?: number;
  /** Never pay for this one: quote it (free) and use the fallback. */
  quoteOnly?: boolean;
  /**
   * Send the ask as `{intent, query}` (plain language) instead of `{intent, params}`.
   * Needed for intents that publish no input schema: the node refuses any params
   * for them with 400 no_input_schema (e.g. AIR_QUALITY_INDEX_GENERAL). `params`
   * is still stored in the ledger and used as the cache key.
   */
  query?: string;
}

let client: Telegraph | undefined;
// Set once the wallet turns out to be unfunded, so a run does not keep signing
// payments that will be refused. It clears after PAY_RETRY_MS, so a running
// server starts paying again within a minute of the wallet being funded. The
// spend cap is different: once reached it holds for the life of the process.
let payingOff: string | undefined;
let payingOffAt = 0;
const PAY_RETRY_MS = 60_000;
const CAP_REACHED = "MAX_SPEND_USD cap reached";

function refreshPaying() {
  // The cap resets at UTC midnight (see Telegraph.ask), and so does this flag.
  if (payingOff === CAP_REACHED && new Date(payingOffAt).toISOString().slice(0, 10) !== new Date().toISOString().slice(0, 10)) payingOff = undefined;
  if (payingOff && payingOff !== CAP_REACHED && Date.now() - payingOffAt > PAY_RETRY_MS) {
    payingOff = undefined;
    client?.refreshFunding?.();
  }
}

export function telegraph(): Telegraph {
  return (client ??= new Telegraph());
}

/** For tests: swap in a fake client. */
export function setTelegraph(t: Telegraph | undefined) {
  client = t;
  payingOff = undefined;
}

export function payingStatus(): { canPay: boolean; reason?: string; spentUsd: number; capUsd: number; address?: string } {
  refreshPaying();
  const t = telegraph();
  return { canPay: t.canPay && !payingOff, reason: !t.canPay ? "no PRIVATE_KEY in .env" : payingOff, spentUsd: t.spentUsd, capUsd: t.maxSpendUsd, address: t.account?.address };
}

export async function buy(intent: string, params: Record<string, unknown>, opts: BuyOptions): Promise<Bought> {
  const started = Date.now();
  refreshPaying();
  const t = telegraph();
  const need = opts.need ?? [];
  const paramsJson = stableJson(params);
  const base = { intent, params, at: new Date().toISOString() };
  const request = opts.query ? { intent, query: opts.query } : { intent, params };

  // 1) cache
  if (opts.maxAgeHours && opts.maxAgeHours > 0) {
    const row = db()
      .prepare(
        `SELECT * FROM asks WHERE intent = ? AND params = ? AND mode = 'paid' AND trusted = 1
         AND at >= strftime('%Y-%m-%dT%H:%M:%SZ','now', ?) ORDER BY id DESC LIMIT 1`,
      )
      .get(intent, paramsJson, `-${Math.round(opts.maxAgeHours * 60)} minutes`) as any;
    if (row) {
      return record(opts, started, {
        ...base,
        mode: "cache",
        trusted: true,
        value: JSON.parse(row.value),
        field_status: row.field_status ? JSON.parse(row.field_status) : undefined,
        cost_usd: 0,
        quote_usd: row.quote_usd ?? undefined,
        miner_id: row.miner_id ?? undefined,
        miner_name: row.miner_name ?? undefined,
        rail: row.rail ?? undefined,
        receipt_hash: row.receipt_hash ?? undefined,
        signal_hash: row.signal_hash ?? undefined,
        epoch_id: row.epoch_id ?? undefined,
        tx_hash: row.tx_hash ?? undefined,
        note: `reused paid ask #${row.id} from ${row.at}`,
      });
    }
  }

  // 2) Telegraph
  let note: string | undefined;
  let quoteUsd: number | undefined;
  let billedUsd = 0;
  const skipReason = opts.quoteOnly ? undefined : quoteOnlyReason(intent);
  const mayPay = t.canPay && !payingOff && !opts.quoteOnly && !skipReason;
  let direct = directMiner(intent);
  const directNote = (why: string) => `direct ask to ${direct} refused before payment (${why}); routed by the node instead`;

  if (mayPay) {
    const tries = (opts.retries ?? 2) + 1;
    for (let i = 0; i < tries; i++) {
      try {
        const r = await t.ask(request, direct);
        const problem = judge(r, need, opts.sanity);
        if (!problem) {
          return record(opts, started, { ...base, ...fromAsk(r), mode: "paid", trusted: true, value: r.result ?? {} }, r);
        }
        // Delivered and billed, but not usable. Keep the row: it is evidence of
        // a quality gap on this intent. Then fall through to the fallback.
        billedUsd = r.cost_usd ?? 0;
        note = `paid Telegraph answer from ${r.miner_name || r.miner_id} not trusted: ${problem}`;
        record({ ...opts }, started, { ...base, ...fromAsk(r), mode: "paid", trusted: false, value: r.result ?? {}, note }, r);
        break;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const status = e instanceof TelegraphError ? e.status : 0;
        // A named miner that refuses with an HTTP error was not paid (direct-ask
        // errors come before payment), so the same ask may go to the router.
        if (direct && e instanceof TelegraphError && status !== 402) {
          note = directNote(`${status} ${msg.slice(0, 120)}`);
          direct = undefined;
          i--;
          continue;
        }
        note = `${note ? `${note}; ` : ""}Telegraph ask failed${status ? ` (${status})` : ""}: ${msg.slice(0, 200)}`;
        if (status === 400) break; // bad params: retrying cannot help
        // Only a failure before any payment was sent is retried. A timeout or
        // dropped connection may have happened after the node took payment, and
        // asking again could pay twice for one answer.
        if (!(e instanceof TelegraphError)) i = tries;
        if (status === 402 || /insufficient|not accepted|Budget cap/i.test(msg)) {
          // No funds (or the per-run cap is reached): stop trying to pay this run.
          payingOff = /Budget cap/.test(msg) ? CAP_REACHED : "wallet has no test USDC or escrow balance";
          payingOffAt = Date.now();
          note = `Telegraph not paid: ${payingOff}`;
          break;
        }
        if (i < tries - 1) await sleep(800 * (i + 1));
      }
    }
  } else {
    note = opts.quoteOnly
      ? "quote only (caller asked not to pay)"
      : skipReason
        ? `quote only: paid answers on this intent are not usable (${skipReason}); see src/routing.ts`
        : `Telegraph not paid: ${!t.canPay ? "no PRIVATE_KEY in .env" : payingOff}`;
  }

  // A free quote still proves the intent exists, the params validate and what it would cost.
  if (!billedUsd) {
    try {
      quoteUsd = (await t.quote(request)).priceUsd;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      note = `${note ?? ""}; quote failed: ${msg.slice(0, 160)}`.replace(/^; /, "");
    }
  }

  // 3) fallback
  if (opts.fallback) {
    try {
      const value = await opts.fallback.fetch();
      const missing = need.filter((f) => value[f] == null);
      const row = record(opts, started, {
        ...base,
        mode: "fallback",
        trusted: missing.length === 0,
        value,
        cost_usd: 0,
        quote_usd: quoteUsd,
        provider: opts.fallback.provider,
        provider_url: opts.fallback.url,
        note: missing.length ? `${note ?? ""}; fallback lacks ${missing.join(", ")}`.replace(/^; /, "") : note,
      });
      // The ledger holds the billed-but-rejected Telegraph answer as its own
      // row, so this row is stored at $0. The returned data point carries the
      // amount, so a report's cost includes money spent on an unusable answer.
      return { ...row, cost_usd: billedUsd };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      note = `${note ?? ""}; fallback ${opts.fallback.provider} failed: ${msg.slice(0, 160)}`.replace(/^; /, "");
    }
  }

  return { ...record(opts, started, { ...base, mode: "unavailable", trusted: false, value: {}, cost_usd: 0, quote_usd: quoteUsd, note }), cost_usd: billedUsd };
}

/** Total paid in a set of data points (cache and fallback rows cost nothing). */
export function totalCost(evidence: Bought[]): number {
  return Math.round(evidence.reduce((s, b) => s + (b.cost_usd || 0), 0) * 1e6) / 1e6;
}

// ---------- internals ----------

function judge(r: AskResult, need: string[], sanity?: (v: Record<string, unknown>) => string | undefined): string | undefined {
  if (need.length && !fieldsOk(r, need)) {
    const bad = need.filter((f) => r.field_status?.[f] !== "ok" || r.result?.[f] == null);
    return r.result_shape !== "intent" ? `answer came back raw, not in the intent's shape` : `fields not ok: ${bad.map((f) => `${f}=${r.field_status?.[f] ?? "absent"}`).join(", ")}`;
  }
  return sanity?.(r.result ?? {});
}

function fromAsk(r: AskResult) {
  return {
    field_status: r.field_status as Record<string, string> | undefined,
    cost_usd: r.cost_usd ?? 0,
    quote_usd: r.cost_usd ?? undefined,
    miner_id: r.miner_id,
    miner_name: r.miner_name,
    rail: r.rail,
    receipt_hash: r.receipt?.receipt_hash,
    signal_hash: r.signal_hash,
    epoch_id: r.receipt?.epoch_id,
    tx_hash: r.receipt?.tx_hash,
  };
}

function record(opts: BuyOptions, started: number, b: Omit<Bought, "ask_id">, raw?: AskResult): Bought {
  const r = db()
    .prepare(
      `INSERT INTO asks (farm_id, stage, intent, params, mode, trusted, value, field_status, cost_usd, quote_usd,
         miner_id, miner_name, rail, receipt_hash, signal_hash, epoch_id, tx_hash, receipt, provider, provider_url, note, ms)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      opts.farmId ?? null,
      opts.stage,
      b.intent,
      stableJson(b.params),
      b.mode,
      b.trusted ? 1 : 0,
      JSON.stringify(b.value ?? {}),
      b.field_status ? JSON.stringify(b.field_status) : null,
      b.cost_usd ?? 0,
      b.quote_usd ?? null,
      b.miner_id ?? null,
      b.miner_name ?? null,
      b.rail ?? null,
      b.receipt_hash ?? null,
      b.signal_hash ?? null,
      b.epoch_id ?? null,
      b.tx_hash ?? null,
      raw?.receipt ? JSON.stringify(raw.receipt) : null,
      b.provider ?? null,
      b.provider_url ?? null,
      b.note ?? null,
      Date.now() - started,
    );
  return { ...b, ask_id: Number(r.lastInsertRowid) };
}

/** JSON with sorted keys, so the same params always produce the same cache key. */
export function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val as object).sort(([a], [b]) => a.localeCompare(b)))
      : val,
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

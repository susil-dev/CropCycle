// Free, key-less exchange rates for the sell stage, and the sanity check that
// guards a Telegraph CURRENCY_EXCHANGE_CONVERT answer.
//
// Rates are always expressed as "units of <ccy> per 1 USD" (USD -> ccy).
// Sources, tried in order:
//   1. Frankfurter (ECB reference rates, ~30 currencies, no key)
//   2. open.er-api.com (ExchangeRate-API open endpoint, ~160 currencies incl.
//      AED, SAR, KES, BDT, EGP, VND which the ECB does not publish; no key)

export interface UsdRate {
  /** Units of `currency` per 1 USD. */
  rate: number;
  currency: string;
  provider: string;
  url: string;
  date?: string;
}

const FRANKFURTER = "https://api.frankfurter.dev/v1/latest";
const OPEN_ER = "https://open.er-api.com/v6/latest/USD";

// One fetch of the open.er-api table serves every currency in a run.
let openErTable: Promise<{ rates: Record<string, number>; date?: string }> | undefined;

/** For tests: forget memoised tables. */
export function resetFxCache() {
  openErTable = undefined;
}

/** USD -> currency from a free source. Throws when no source has the currency. */
export async function usdRateFallback(currency: string): Promise<UsdRate> {
  const ccy = currency.toUpperCase();
  if (ccy === "USD") return { rate: 1, currency: "USD", provider: "identity", url: "" };
  const errors: string[] = [];

  const fUrl = `${FRANKFURTER}?from=USD&to=${ccy}`;
  try {
    const res = await fetch(fUrl, { signal: AbortSignal.timeout(15_000) });
    if (res.ok) {
      const body = (await res.json()) as { rates?: Record<string, number>; date?: string };
      const r = body.rates?.[ccy];
      if (typeof r === "number" && r > 0) return { rate: r, currency: ccy, provider: "Frankfurter (ECB reference rates)", url: fUrl, date: body.date };
      errors.push(`Frankfurter has no ${ccy}`);
    } else errors.push(`Frankfurter HTTP ${res.status}`);
  } catch (e) {
    errors.push(`Frankfurter: ${(e as Error).message}`);
  }

  try {
    openErTable ??= (async () => {
      const res = await fetch(OPEN_ER, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { result?: string; rates?: Record<string, number>; time_last_update_utc?: string };
      if (body.result !== "success" || !body.rates) throw new Error("no rates in answer");
      return { rates: body.rates, date: body.time_last_update_utc };
    })();
    const t = await openErTable;
    const r = t.rates[ccy];
    if (typeof r === "number" && r > 0) return { rate: r, currency: ccy, provider: "open.er-api.com (ExchangeRate-API open access)", url: OPEN_ER, date: t.date };
    errors.push(`open.er-api has no ${ccy}`);
  } catch (e) {
    openErTable = undefined;
    errors.push(`open.er-api: ${(e as Error).message}`);
  }
  throw new Error(errors.join("; "));
}

/**
 * Checks a USD -> ccy rate from Telegraph against a reference rate.
 * Returns a reason to reject it, or undefined when it is acceptable.
 *   - within `tolerance` (default 5 %) of the reference: accepted
 *   - within tolerance of 1/reference: rejected as an inverted rate (the live
 *     node was reported to answer some FX intents the wrong way round)
 *   - otherwise rejected as too far from the reference
 * Without a reference only a coarse positivity check is possible.
 */
export function fxSanity(telegraphRate: number, referenceRate: number | undefined, tolerance = 0.05): string | undefined {
  if (!Number.isFinite(telegraphRate) || telegraphRate <= 0) return `rate ${telegraphRate} is not a positive number`;
  if (referenceRate == null || !(referenceRate > 0)) return undefined;
  const off = Math.abs(telegraphRate / referenceRate - 1);
  if (off <= tolerance) return undefined;
  const inv = Math.abs(telegraphRate * referenceRate - 1);
  if (inv <= tolerance) return `inverted rate: ${telegraphRate} looks like 1/${referenceRate.toPrecision(6)}`;
  return `rate ${telegraphRate} is ${(off * 100).toFixed(1)}% away from the reference ${referenceRate.toPrecision(6)} (tolerance ${(tolerance * 100).toFixed(0)}%)`;
}

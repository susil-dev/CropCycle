// Date checks shared by the CLI and the API.

/** True for a real calendar date written YYYY-MM-DD (so not 2026-02-30 or 2026-99-99). */
export function isRealDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); positive when `to` is later. */
export function daysApart(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Checks a sowing date. Returns the problem as text, or undefined if it is fine.
 * A day of slack covers farms whose local date is ahead of UTC.
 */
// ---------- country and currency codes ----------

const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
const currencies = new Set(Intl.supportedValuesOf("currency"));

/** True for an ISO 3166-1 alpha-2 country code the runtime knows (so not "XX"). */
export function isCountryCode(s: unknown): boolean {
  if (typeof s !== "string" || !/^[A-Za-z]{2}$/.test(s)) return false;
  const c = s.toUpperCase();
  // User-assigned codes (AA, QM-QZ, XA-XZ, ZZ) are not countries, even where the runtime names them ("Unknown Region").
  if (c === "AA" || c === "ZZ" || /^Q[M-Z]$/.test(c) || /^X[A-Z]$/.test(c)) return false;
  return regions.of(c) !== undefined;
}

/** True for an ISO 4217 currency code the runtime knows. */
export function isCurrencyCode(s: unknown): boolean {
  return typeof s === "string" && /^[A-Za-z]{3}$/.test(s) && currencies.has(s.toUpperCase());
}

export function sowingDateProblem(s: unknown, maxAgeDays = 730): string | undefined {
  if (!isRealDate(s)) return `"${String(s)}" is not a real calendar date; use YYYY-MM-DD`;
  const age = daysApart(s, todayUtc());
  if (age < -1) return `sowing date ${s} is in the future`;
  if (age > maxAgeDays) return `sowing date ${s} is more than ${maxAgeDays} days ago`;
  return undefined;
}

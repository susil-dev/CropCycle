// Small date helpers for season arithmetic (UTC calendar dates, "YYYY-MM-DD").

export function addDays(iso: string, n: number): string {
  const t = Date.parse(iso.slice(0, 10) + "T00:00:00Z") + Math.round(n) * 86400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso.slice(0, 10) + "T00:00:00Z") - Date.parse(fromIso.slice(0, 10) + "T00:00:00Z")) / 86400_000);
}

export function todayIso(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "November 2026" */
export function monthYear(iso: string): string {
  const d = new Date(iso.slice(0, 10) + "T00:00:00Z");
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "mid-November" style label for a date. */
export function roughDate(iso: string): string {
  const d = new Date(iso.slice(0, 10) + "T00:00:00Z");
  const day = d.getUTCDate();
  const part = day <= 10 ? "early" : day <= 20 ? "mid" : "late";
  return `${part}-${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** A real calendar date written as YYYY-MM-DD (round-trips through Date, so 2026-02-30 is refused). */
export function isIsoDate(s: string | undefined): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + "T00:00:00Z");
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/** How far a plan's season start may lie from today. */
export const SEASON_START_MAX_PAST_DAYS = 30;
export const SEASON_START_MAX_AHEAD_DAYS = 365;

/**
 * Problem with a season start date, or undefined when it is usable.
 * Bounds: up to 30 days back (a crop sown recently can still be re-planned)
 * and up to 365 days ahead (next year's season; the normals need 5 complete
 * past windows, and a forecast further out says nothing new).
 */
export function validateSeasonStart(s: string | undefined, today = todayIso()): string | undefined {
  if (s === undefined || s === "") return undefined;
  if (!isIsoDate(s)) return `season_start "${String(s).slice(0, 40)}" is not a real calendar date in the form YYYY-MM-DD`;
  const d = daysBetween(today, s);
  if (d < -SEASON_START_MAX_PAST_DAYS) return `season_start ${s} is ${-d} days in the past; the plan accepts at most ${SEASON_START_MAX_PAST_DAYS} days back (${addDays(today, -SEASON_START_MAX_PAST_DAYS)})`;
  if (d > SEASON_START_MAX_AHEAD_DAYS) return `season_start ${s} is ${d} days ahead; the plan accepts at most ${SEASON_START_MAX_AHEAD_DAYS} days ahead (${addDays(today, SEASON_START_MAX_AHEAD_DAYS)})`;
  return undefined;
}

// CropCycle Farm Signals: a Telegraph miner that answers three intents with the
// same free sources and formulas CropCycle uses as its own fallbacks, so a
// paid answer from this miner and the app's fallback can never disagree.
//   WEATHER_FORECAST_GENERAL  Open-Meteo daily forecast over the window
//   STORM_ALERT_GENERAL       storm risk derived from that forecast
//   NEWS_SEARCH_GENERAL       GDELT DOC 2.0 article list
//   WEATHER_CHECK_TEMPERATURE, WEATHER_FORECAST_VERIFY_GENERAL: see records.ts

import { forecastDaily, forecastToIntent, stormFromForecast, type ForecastDay } from "../src/fallback/weather.js";
import { gdeltUrl, newsFromGdelt } from "../src/fallback/current.js";

export class MinerError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface Place {
  lat: number;
  lon: number;
  label: string;
  /** Other places the geocoder knows by the same name, when the request did not say which one. */
  alternatives?: string[];
}

/**
 * One sentence that says which place an answer is for. Apps on this network
 * have been sent a storm in Iran for "Kerman" in California (bounties #211), so
 * every answer echoes the resolved place, its coordinates and, if the name was
 * ambiguous, the other places it could have meant and how to pick one.
 */
export function placeNote(asked: string, p: Place): string {
  const at = `${p.label} (${p.lat.toFixed(2)}, ${p.lon.toFixed(2)})`;
  if (!p.alternatives?.length) return `Place: ${at}.`;
  return `Place: ${at}. "${asked.trim()}" also names ${p.alternatives.join("; ")}; send "name, region or country" or "lat,lon" to choose another.`;
}

const GEOCODE = "https://geocoding-api.open-meteo.com/v1/search";

/** One retry, after a short pause, on a network error, a 5xx or a 429: free APIs blip, and a miner that fails a scoring question loses rank. */
export async function fetchRetry(fetchImpl: typeof fetch, url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const { timeoutMs = 10_000, ...rest } = init;
  let last: unknown;
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetchImpl(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status < 500 && res.status !== 429) return res;
      last = new Error(`${new URL(url).hostname} answered ${res.status}`);
    } catch (e) {
      last = e;
    }
    if (i === 0) await new Promise((r) => setTimeout(r, 700));
  }
  throw last instanceof Error ? last : new Error(String(last));
}
const COORDS = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

/** "lat,lon" or a place name such as "Nakuru, Kenya"; the qualifiers after the first comma pick among same-named places. */
export async function resolvePlace(location: string, fetchImpl: typeof fetch = fetch): Promise<Place> {
  const text = location.trim();
  if (!text) throw new MinerError("location is required", 400);
  const m = COORDS.exec(text);
  if (m) {
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new MinerError(`coordinates out of range: ${text}`, 400);
    return { lat, lon, label: `${lat},${lon}` };
  }
  const [name, ...rest] = text.split(",").map((s) => s.trim()).filter(Boolean);
  const qualifiers = rest.map((s) => s.toLowerCase());
  const url = `${GEOCODE}?${new URLSearchParams({ name: name!, count: "10", language: "en", format: "json" })}`;
  const res = await fetchRetry(fetchImpl, url, { timeoutMs: 10_000 }).catch((e) => {
    throw new MinerError(`geocoder unreachable: ${e instanceof Error ? e.message : e}`, 502);
  });
  if (!res.ok) throw new MinerError(`geocoder answered ${res.status}`, 502);
  const results: any[] = ((await res.json()) as any)?.results ?? [];
  if (!results.length) throw new MinerError(`place not found: ${text}`, 404);
  const fits = (r: any) =>
    qualifiers.every((q) => [r.country, r.country_code, r.admin1, r.admin2].some((v) => typeof v === "string" && v.toLowerCase() === q));
  const named = (x: any) => [x.name, x.admin1, x.country].filter((v, i, a) => v && a.indexOf(v) === i).join(", ");
  const fitting = qualifiers.length ? results.find(fits) : undefined;
  const r = fitting ?? results[0];
  const label = named(r);
  // Only an unqualified (or unmatched) name is ambiguous; list up to 3 distinct others.
  const alternatives = fitting
    ? []
    : [...new Set(results.filter((x) => x !== r && String(x.name).toLowerCase() === String(r.name).toLowerCase()).map(named))].filter((l) => l !== label).slice(0, 3);
  return { lat: r.latitude, lon: r.longitude, label, ...(alternatives.length ? { alternatives } : {}) };
}

/** Forecast days covering a window in hours: 24 h is today only, capped at Open-Meteo's 16 days. */
export function windowDays(windowHours: unknown): number {
  const h = Number(windowHours);
  if (windowHours == null || windowHours === "" || !Number.isFinite(h) || h <= 0) return 1;
  return Math.min(16, Math.max(1, Math.ceil(h / 24)));
}

/** What a farmer does with a forecast: frost and heat days, and the first calm, dry day to spray. */
export function farmNotes(days: ForecastDay[]): string[] {
  const notes: string[] = [];
  const frost = days.filter((d) => typeof d.temp_min_c === "number" && d.temp_min_c <= 0).map((d) => d.date);
  const heat = days.filter((d) => typeof d.temp_max_c === "number" && d.temp_max_c >= 35).map((d) => d.date);
  if (frost.length) notes.push(`frost risk on ${frost.join(", ")}`);
  if (heat.length) notes.push(`heat stress (35 C or more) on ${heat.join(", ")}`);
  if (days.length >= 2) {
    const calm = days.find((d) => (d.gust_max_kmh ?? 99) < 25 && (d.precip_mm ?? 99) < 1 && (d.precip_prob_pct ?? 0) <= 40);
    notes.push(calm ? `first calm, dry day for spraying: ${calm.date} (gusts under 25 km/h, under 1 mm rain)` : "no calm, dry day for spraying in this window");
  }
  return notes;
}

const modelsUrl = (lat: number, lon: number, days: number) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max&forecast_days=${days}&timezone=auto&models=ecmwf_ifs025,gfs_seamless`;

/** How far ECMWF and GFS disagree on the window's highest temperature: a plain confidence signal. */
export async function modelSpread(lat: number, lon: number, days: number, fetchImpl: typeof fetch = fetch): Promise<number | null> {
  try {
    const res = await fetchImpl(modelsUrl(lat, lon, days), { signal: AbortSignal.timeout(6_000) });
    const d = ((await res.json()) as any)?.daily;
    const max = (k: string) => Math.max(...((d?.[k] ?? []) as unknown[]).filter((x): x is number => typeof x === "number"));
    const a = max("temperature_2m_max_ecmwf_ifs025");
    const b = max("temperature_2m_max_gfs_seamless");
    return Number.isFinite(a) && Number.isFinite(b) ? Math.round(Math.abs(a - b) * 10) / 10 : null;
  } catch {
    return null;
  }
}

export async function forecast(location: string, windowHours?: unknown): Promise<Record<string, unknown>> {
  const place = await resolvePlace(location);
  const n = windowDays(windowHours);
  const [{ url, days }, spread] = await Promise.all([forecastDaily(place.lat, place.lon, n), modelSpread(place.lat, place.lon, n)]);
  const out = forecastToIntent(place.label, days);
  if (days.length === 1) out.when = days[0]!.date;
  const notes = farmNotes(days);
  const confidence = spread == null ? "" : spread <= 2 ? ` ECMWF and GFS agree on the high within ${spread} C.` : ` ECMWF and GFS differ by ${spread} C on the high: lower confidence.`;
  const summary = `${placeNote(location, place)} ${out.when}: high ${out.temp_max_c} C, low ${out.temp_min_c} C, ${out.condition}, peak chance of rain ${out.precipitation_probability_pct}%.${notes.length ? ` Farm notes: ${notes.join("; ")}.` : ""}${confidence}`;
  return { ...out, summary, farm_notes: notes, model_spread_c: spread, latitude: place.lat, longitude: place.lon, source: url, ...(place.alternatives ? { other_places: place.alternatives } : {}) };
}

export async function storm(location: string, windowHours?: unknown): Promise<Record<string, unknown>> {
  const place = await resolvePlace(location);
  // A storm window shorter than three days says little about what is coming.
  const { url, days } = await forecastDaily(place.lat, place.lon, Math.max(windowDays(windowHours ?? 72), 1));
  const out = stormFromForecast(place.label, days);
  const summary = `${placeNote(location, place)} ${out.window}: storm risk ${out.risk_level} (${out.risk_score}), peak gust ${out.peak_gust_kmh} km/h, ${out.precipitation_mm} mm precipitation. Computed for this place's own forecast, not a global event feed.`;
  return { ...out, summary, latitude: place.lat, longitude: place.lon, source: url, ...(place.alternatives ? { other_places: place.alternatives } : {}) };
}

const STOP = new Set(
  "a an the of on in at for to from by with about any all and is are was were be has have recent latest new news report reports reported outbreak outbreaks today this week month year current currently what whats is there".split(" "),
);
const MONTHS = new Set("january february march april may june july august september october november december".split(" "));
const PREPOSITIONS = new Set(["on", "in", "at", "for", "across", "near", "around", "affecting"]);
const isContextWord = (w: string) => /^[A-Z][a-z]/.test(w) && !MONTHS.has(w.toLowerCase());
const isNoise = (w: string) => STOP.has(w.toLowerCase()) || MONTHS.has(w.toLowerCase()) || /^\d{4}$/.test(w);

/**
 * A GDELT DOC query from a plain search phrase. GDELT reads any "or" as a
 * boolean and refuses it outside parentheses, and ANDs every word, so a
 * sentence finds nothing. The result is one OR group of short topic phrases
 * plus the place names: "Recent news of fall armyworm or aphids outbreaks on
 * maize in Kenya" becomes `("fall armyworm" OR aphids) Kenya`.
 */
export function gdeltQuery(query: string): string {
  const q = query.trim().replace(/[?!.]+$/, "").replace(/\s+/g, " ");
  if (!q) throw new MinerError("query is required", 400);
  if (q.includes("(")) return q;
  const context: string[] = [];
  const topics: string[] = [];
  for (const part of q.split(/\s+or\s+/i)) {
    const words = part.split(" ").filter(Boolean);
    for (const w of words) if (isContextWord(w) && !context.includes(w) && !STOP.has(w.toLowerCase())) context.push(w);
    const cut = words.findIndex((w, i) => i > 0 && PREPOSITIONS.has(w.toLowerCase()));
    const head = (cut > 0 ? words.slice(0, cut) : words).filter((w) => !isNoise(w) && !isContextWord(w));
    if (head.length) topics.push(head.slice(-3).join(" ").toLowerCase());
  }
  const uniq = [...new Set(topics)].map((t) => (t.includes(" ") ? `"${t}"` : t));
  const group = uniq.length > 1 ? `(${uniq.join(" OR ")})` : (uniq[0] ?? "");
  const out = [group, ...context].filter(Boolean).join(" ");
  if (!out) throw new MinerError(`no search terms left in: ${query}`, 400);
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GDELT answers its 5-second rate limit and its query errors as 200 text, not JSON. */
async function gdelt(q: string, fetchImpl: typeof fetch = fetch): Promise<any> {
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await fetchImpl(gdeltUrl(q), { signal: AbortSignal.timeout(20_000) });
    } catch (e) {
      if (attempt === 0) {
        await sleep(2_000);
        continue;
      }
      throw new MinerError(`GDELT unreachable: ${e instanceof Error ? e.message : e}`, 502);
    }
    const text = await res.text();
    if (res.ok && text.trimStart().startsWith("{")) return JSON.parse(text);
    if ((res.status === 429 || /limit requests/i.test(text)) && attempt === 0) {
      await sleep(5_500);
      continue;
    }
    const limited = res.status === 429 || /limit requests/i.test(text);
    throw new MinerError(`GDELT: ${text.slice(0, 160).trim() || res.status}`, limited ? 503 : res.ok ? 422 : 502);
  }
}

export async function news(query: string, fetchImpl: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const q = gdeltQuery(query);
  const out = newsFromGdelt(await gdelt(q, fetchImpl));
  return { ...out, summary: out.brief, query: q, source: "GDELT DOC 2.0, last 14 days" };
}

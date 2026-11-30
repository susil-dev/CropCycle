// CropCycle Farm Signals: a Telegraph miner that answers three intents with the
// same free sources and formulas CropCycle uses as its own fallbacks, so a
// paid answer from this miner and the app's fallback can never disagree.
//   WEATHER_FORECAST_GENERAL  Open-Meteo daily forecast over the window
//   STORM_ALERT_GENERAL       storm risk derived from that forecast
//   NEWS_SEARCH_GENERAL       GDELT DOC 2.0 article list

import { forecastDaily, forecastToIntent, stormFromForecast } from "../src/fallback/weather.js";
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
}

const GEOCODE = "https://geocoding-api.open-meteo.com/v1/search";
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
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new MinerError(`geocoder answered ${res.status}`, 502);
  const results: any[] = ((await res.json()) as any)?.results ?? [];
  if (!results.length) throw new MinerError(`place not found: ${text}`, 404);
  const fits = (r: any) =>
    qualifiers.every((q) => [r.country, r.country_code, r.admin1, r.admin2].some((v) => typeof v === "string" && v.toLowerCase() === q));
  const r = results.find(fits) ?? results[0];
  const label = [r.name, r.admin1, r.country].filter((v, i, a) => v && a.indexOf(v) === i).join(", ");
  return { lat: r.latitude, lon: r.longitude, label };
}

/** Forecast days covering a window in hours: 24 h is today only, capped at Open-Meteo's 16 days. */
export function windowDays(windowHours: unknown): number {
  const h = Number(windowHours);
  if (windowHours == null || windowHours === "" || !Number.isFinite(h) || h <= 0) return 1;
  return Math.min(16, Math.max(1, Math.ceil(h / 24)));
}

export async function forecast(location: string, windowHours?: unknown): Promise<Record<string, unknown>> {
  const place = await resolvePlace(location);
  const { url, days } = await forecastDaily(place.lat, place.lon, windowDays(windowHours));
  const out = forecastToIntent(place.label, days);
  if (days.length === 1) out.when = days[0]!.date;
  const summary = `${place.label}, ${out.when}: high ${out.temp_max_c} C, low ${out.temp_min_c} C, ${out.condition}, peak chance of rain ${out.precipitation_probability_pct}%.`;
  return { ...out, summary, latitude: place.lat, longitude: place.lon, source: url };
}

export async function storm(location: string, windowHours?: unknown): Promise<Record<string, unknown>> {
  const place = await resolvePlace(location);
  // A storm window shorter than three days says little about what is coming.
  const { url, days } = await forecastDaily(place.lat, place.lon, Math.max(windowDays(windowHours ?? 72), 1));
  const out = stormFromForecast(place.label, days);
  const summary = `${place.label}, ${out.window}: storm risk ${out.risk_level} (${out.risk_score}), peak gust ${out.peak_gust_kmh} km/h, ${out.precipitation_mm} mm precipitation.`;
  return { ...out, summary, latitude: place.lat, longitude: place.lon, source: url };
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

// Free, key-less weather sources used as buy() fallbacks by the plan stage:
// Open-Meteo forecast (10 days), a storm-risk grade derived from that forecast,
// Open-Meteo air quality, and season "normals" from the Open-Meteo archive.
// Each function returns plain data plus the URL it called, for the audit trail.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const FORECAST = "https://api.open-meteo.com/v1/forecast";
const ARCHIVE = "https://archive-api.open-meteo.com/v1/archive";
const AIR = "https://air-quality-api.open-meteo.com/v1/air-quality";

/** Base pause between retries; tests set CROPCYCLE_RETRY_MS=0. */
const RETRY_MS = Number(process.env.CROPCYCLE_RETRY_MS ?? 1500);

/** Longest pause honoured from a Retry-After header, ms. */
const MAX_RETRY_AFTER_MS = 60_000;

/** A 429 from a free API: the request was fine, the caller is over the provider's rate limit. */
export class RateLimitedError extends Error {}

/**
 * GET a JSON body; retried with growing pauses on a network error, 5xx,
 * Open-Meteo's "overloaded" reply or 429 (rate limit, honouring Retry-After).
 * A 429 that outlasts the retries throws RateLimitedError, so callers can say
 * "rate-limited" rather than "no data".
 */
export async function getJson(url: string, timeoutMs = 30_000, retries = 3): Promise<any> {
  let last: unknown;
  for (let i = 0; i <= retries; i++) {
    let wait = RETRY_MS * (i + 1);
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
      // Open-Meteo's elevation API answers `[nan]` for points it has no data for, which is not JSON.
      const body = await res.text().then((t) => JSON.parse(t.replace(/\bnan\b/gi, "null"))).catch(() => undefined);
      if (res.ok && body && !body.error) return body;
      if (res.status === 429) {
        last = new RateLimitedError(`rate-limited (429) by ${new URL(url).hostname}: ${body?.reason ?? "too many requests"}`);
        const ra = Number(res.headers.get("retry-after"));
        if (Number.isFinite(ra) && ra > 0) wait = Math.min(MAX_RETRY_AFTER_MS, Math.max(wait, ra * 1000));
        else wait = Math.max(wait, RETRY_MS * 4 * (i + 1)); // per-minute limits: back off harder
      } else {
        last = new Error(`${res.status} ${body?.reason ?? res.statusText}`);
        if (res.status >= 400 && res.status < 500) break;
      }
    } catch (e) {
      last = e;
    }
    if (i < retries) await new Promise((r) => setTimeout(r, wait));
  }
  throw last instanceof Error ? last : new Error(String(last));
}

const r1 = (x: number) => Math.round(x * 10) / 10;

// ---------- 10-day forecast ----------

export interface ForecastDay {
  date: string;
  temp_max_c: number | null;
  temp_min_c: number | null;
  precip_mm: number | null;
  precip_prob_pct: number | null;
  wind_max_kmh: number | null;
  gust_max_kmh: number | null;
  weather_code: number | null;
}

export function forecastUrl(lat: number, lon: number, days = 10): string {
  const daily = "temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,weather_code";
  return `${FORECAST}?latitude=${lat}&longitude=${lon}&daily=${daily}&forecast_days=${days}&timezone=auto`;
}

export async function forecastDaily(lat: number, lon: number, days = 10): Promise<{ url: string; days: ForecastDay[] }> {
  const url = forecastUrl(lat, lon, days);
  const d = (await getJson(url)).daily;
  const at = (k: string, i: number) => (d?.[k]?.[i] ?? null) as number | null;
  const out: ForecastDay[] = (d?.time ?? []).map((date: string, i: number) => ({
    date,
    temp_max_c: at("temperature_2m_max", i),
    temp_min_c: at("temperature_2m_min", i),
    precip_mm: at("precipitation_sum", i),
    precip_prob_pct: at("precipitation_probability_max", i),
    wind_max_kmh: at("wind_speed_10m_max", i),
    gust_max_kmh: at("wind_gusts_10m_max", i),
    weather_code: at("weather_code", i),
  }));
  if (!out.length) throw new Error("Open-Meteo forecast returned no days");
  return { url, days: out };
}

/** Maps daily forecast days into WEATHER_FORECAST_GENERAL's response fields (plus `daily`, our extra). */
export function forecastToIntent(location: string, days: ForecastDay[]): Record<string, unknown> {
  const nums = (k: keyof ForecastDay) => days.map((d) => d[k]).filter((v): v is number => typeof v === "number");
  const tmax = nums("temp_max_c");
  const tmin = nums("temp_min_c");
  const prob = nums("precip_prob_pct");
  const rain = nums("precip_mm").reduce((s, v) => s + v, 0);
  const codes = nums("weather_code");
  return {
    location,
    when: days.length ? `${days[0].date} to ${days[days.length - 1].date}` : "",
    temp_max_c: tmax.length ? Math.max(...tmax) : null,
    temp_min_c: tmin.length ? Math.min(...tmin) : null,
    precipitation_probability_pct: prob.length ? Math.max(...prob) : null,
    condition: describeCodes(codes, rain),
    precipitation_mm: r1(rain),
    daily: days,
  };
}

function describeCodes(codes: number[], rainMm: number): string {
  if (codes.some((c) => c >= 95)) return `thunderstorms possible, ${r1(rainMm)} mm rain over the window`;
  if (codes.some((c) => (c >= 71 && c <= 77) || c === 85 || c === 86)) return `snow possible, ${r1(rainMm)} mm precipitation over the window`;
  if (rainMm >= 10) return `showers, ${r1(rainMm)} mm rain over the window`;
  if (codes.every((c) => c <= 3)) return "mostly dry, clear to partly cloudy";
  return `mostly dry, ${r1(rainMm)} mm rain over the window`;
}

// ---------- storm risk, derived from the forecast ----------

export type StormLevel = "LOW" | "MODERATE" | "HIGH" | "SEVERE";

/**
 * Local climate used to scale the storm thresholds: the mean daily rain of the
 * season normals over the forecast period. Without it the fixed worldwide
 * thresholds apply.
 */
export interface StormClimate {
  mean_daily_rain_mm: number;
}

/** A season is "wet" for storm purposes when the normals average at least this much rain a day (about 90 mm a month). */
export const WET_SEASON_MM_PER_DAY = 3;

/**
 * Storm risk for one day, 0-1, the largest of three parts:
 *   gusts:        0 at <= 40 km/h, 1 at >= 100 km/h (linear)
 *   rain:         0 at <= R0 mm/day, 1 at >= R0 + 60 mm/day (linear), where
 *                 R0 = max(10, 3 x the normal mean daily rain), so a 30 mm day
 *                 in a tropical wet season is not graded like one in a dry place
 *   thunderstorm: WMO code 95 -> 0.6 (0.35 in a wet season, where thunderstorms
 *                 are routine), 96 or 99 (with hail) -> 0.8
 */
export function dayStormRisk(d: Pick<ForecastDay, "gust_max_kmh" | "precip_mm" | "weather_code">, climate?: StormClimate): number {
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  const wet = (climate?.mean_daily_rain_mm ?? 0) >= WET_SEASON_MM_PER_DAY;
  const r0 = Math.max(10, 3 * (climate?.mean_daily_rain_mm ?? 0));
  const gust = clamp(((d.gust_max_kmh ?? 0) - 40) / 60);
  const rain = clamp(((d.precip_mm ?? 0) - r0) / 60);
  const code = d.weather_code ?? 0;
  const thunder = code === 96 || code === 99 ? 0.8 : code >= 95 ? (wet ? 0.35 : 0.6) : 0;
  return Math.round(Math.max(gust, rain, thunder) * 100) / 100;
}

/** LOW < 0.25 <= MODERATE < 0.5 <= HIGH < 0.75 <= SEVERE */
export function stormLevel(risk: number): StormLevel {
  return risk >= 0.75 ? "SEVERE" : risk >= 0.5 ? "HIGH" : risk >= 0.25 ? "MODERATE" : "LOW";
}

/** STORM_ALERT_GENERAL's response fields (plus `days` and `climate`, our extras), derived from daily forecast days. */
export function stormFromForecast(location: string, days: ForecastDay[], climate?: StormClimate): Record<string, unknown> {
  const per = days.map((d) => {
    const risk = dayStormRisk(d, climate);
    return { date: d.date, risk, level: stormLevel(risk), gust_max_kmh: d.gust_max_kmh, precip_mm: d.precip_mm, weather_code: d.weather_code };
  });
  const risk = per.reduce((m, d) => Math.max(m, d.risk), 0);
  const gusts = days.map((d) => d.gust_max_kmh).filter((v): v is number => typeof v === "number");
  return {
    location,
    risk_score: risk,
    risk_level: stormLevel(risk),
    peak_gust_kmh: gusts.length ? Math.max(...gusts) : null,
    precipitation_mm: r1(days.reduce((s, d) => s + (d.precip_mm ?? 0), 0)),
    window: days.length ? `${days[0].date} to ${days[days.length - 1].date}` : "",
    days: per,
    climate: climate ? { mean_daily_rain_mm: r1(climate.mean_daily_rain_mm), scaled: true } : { scaled: false },
  };
}

// ---------- elevation (land check) ----------

export function elevationUrl(lat: number | string, lon: number | string): string {
  return `https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`;
}

/** The farm point and four points about 5 km away (0.05 degrees N, E, S, W), latitude clamped to +-90. */
export function elevationPoints(lat: number, lon: number): [number, number][] {
  const c = (x: number) => Math.max(-90, Math.min(90, x));
  return [[lat, lon], [c(lat + 0.05), lon], [lat, lon + 0.05], [c(lat - 0.05), lon], [lat, lon - 0.05]].map(([a, b]) => [Math.round(a * 1e4) / 1e4, Math.round(b * 1e4) / 1e4]) as [number, number][];
}

/**
 * Land/water check at the farm and 4 points about 5 km away, in two calls:
 * - Open-Meteo forecast `soil_moisture_0_to_1cm`: the weather models' land-sea
 *   mask gives exactly 0 over water (oceans, Lake Victoria, Lake Michigan, the
 *   Caspian) and above 0 on land, even in deserts (Sahara, Atacama: 0.01).
 * - terrain height (see `elevation`), for the open-sea case.
 * `all_water` is true when all five soil-moisture values are exactly 0.
 */
export async function landWater(lat: number, lon: number): Promise<{ url: string; value: Record<string, unknown> }> {
  const pts = elevationPoints(lat, lon);
  const url = `${FORECAST}?latitude=${pts.map((p) => p[0]).join(",")}&longitude=${pts.map((p) => p[1]).join(",")}&current=soil_moisture_0_to_1cm&forecast_days=1`;
  const [sm, el] = await Promise.allSettled([getJson(url, 15_000, 2), elevation(lat, lon)]);
  const out: Record<string, unknown> = {};
  if (sm.status === "fulfilled") {
    const arr: any[] = Array.isArray(sm.value) ? sm.value : [sm.value];
    const vals = pts.map((_, i) => {
      const v = arr[i]?.current?.soil_moisture_0_to_1cm;
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    });
    out.soil_moisture_m3m3 = vals;
    out.all_water = vals.every((v) => v === 0);
  } else out.soil_moisture_error = String(sm.reason instanceof Error ? sm.reason.message : sm.reason).slice(0, 120);
  if (el.status === "fulfilled") Object.assign(out, el.value.value);
  else out.elevation_error = String(el.reason instanceof Error ? el.reason.message : el.reason).slice(0, 120);
  if (out.all_water === undefined && out.all_sea === undefined) throw new Error(`land check failed: ${out.soil_moisture_error}; ${out.elevation_error}`);
  return { url, value: out };
}

/**
 * Terrain height from Open-Meteo (Copernicus 90 m DEM) at the farm and 4
 * points around it, in one call. Open sea gives exactly 0; points with no
 * data (the poles) give null. `all_sea` is true when all five are 0 or null:
 * real coastal land, polders (negative) and deltas have some non-zero cell.
 */
export async function elevation(lat: number, lon: number): Promise<{ url: string; value: Record<string, unknown> }> {
  const pts = elevationPoints(lat, lon);
  const url = elevationUrl(pts.map((p) => p[0]).join(","), pts.map((p) => p[1]).join(","));
  const raw: unknown[] = (await getJson(url, 15_000, 1)).elevation ?? [];
  const vals = pts.map((_, i) => (typeof raw[i] === "number" && Number.isFinite(raw[i]) ? (raw[i] as number) : null));
  return { url, value: { elevation_m: vals[0], neighbours_m: vals.slice(1), all_sea: vals.every((v) => v === null || v === 0) } };
}

// ---------- air quality ----------

export function airUrl(lat: number, lon: number): string {
  return `${AIR}?latitude=${lat}&longitude=${lon}&current=us_aqi,pm2_5,pm10,ozone`;
}

/** Current US AQI, PM2.5, PM10 and ozone (ug/m3) from Open-Meteo's air-quality model. */
export async function airQuality(lat: number, lon: number): Promise<{ url: string; value: Record<string, unknown> }> {
  const url = airUrl(lat, lon);
  const c = (await getJson(url)).current ?? {};
  const aqi = typeof c.us_aqi === "number" ? c.us_aqi : null;
  return {
    url,
    value: {
      aqi,
      category: aqi == null ? null : aqiCategory(aqi),
      pm2_5_ugm3: c.pm2_5 ?? null,
      pm10_ugm3: c.pm10 ?? null,
      ozone_ugm3: c.ozone ?? null,
      observed_at: c.time ?? null,
    },
  };
}

export function aqiCategory(aqi: number): string {
  return aqi <= 50 ? "Good" : aqi <= 100 ? "Moderate" : aqi <= 150 ? "Unhealthy for sensitive groups" : aqi <= 200 ? "Unhealthy" : aqi <= 300 ? "Very unhealthy" : "Hazardous";
}

// ---------- season normals from the archive ----------

/** One day of the averaged season: index 0 is the season start date. */
export interface NormalDay {
  t_mean_c: number;
  t_min_c: number;
  precip_mm: number;
  /** Share of the sampled years in which this day's minimum was <= 0 C. */
  frost_prob: number;
}

export interface SeasonNormals {
  start: string;
  days: number;
  years: number[];
  daily: NormalDay[];
}

/** Start years of the last `n` complete windows: each window must end at least a week before today (archive lag). */
export function normalYears(start: string, days: number, n = 5, today = new Date()): number[] {
  const s = new Date(start + "T00:00:00Z");
  const cutoff = today.getTime() - 7 * 86400_000;
  const years: number[] = [];
  for (let y = s.getUTCFullYear(); years.length < n && y > s.getUTCFullYear() - 30; y--) {
    const ws = Date.UTC(y, s.getUTCMonth(), s.getUTCDate());
    if (ws + (days - 1) * 86400_000 <= cutoff) years.unshift(y);
  }
  return years;
}

export function archiveUrl(lat: number, lon: number, from: string, to: string): string {
  return `${ARCHIVE}?latitude=${lat}&longitude=${lon}&start_date=${from}&end_date=${to}&daily=temperature_2m_mean,temperature_2m_min,precipitation_sum&timezone=auto`;
}

/** The single archive URL covering all sampled years' windows. */
export function seasonNormalsUrl(lat: number, lon: number, start: string, days: number, today = new Date()): { url: string; years: number[] } {
  const years = normalYears(start, days, 5, today);
  if (!years.length) return { url: "", years };
  const s = new Date(start + "T00:00:00Z");
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const from = iso(Date.UTC(years[0], s.getUTCMonth(), s.getUTCDate()));
  const to = iso(Date.UTC(years[years.length - 1], s.getUTCMonth(), s.getUTCDate()) + (days - 1) * 86400_000);
  return { url: archiveUrl(lat, lon, from, to), years };
}

/**
 * Day-by-day climatology for `days` days from `start`: each day is the average
 * of the same calendar day over the last 5 complete years. One archive call
 * spans all five windows.
 */
export async function seasonNormals(lat: number, lon: number, start: string, days = 365, today = new Date()): Promise<{ url: string; value: SeasonNormals }> {
  const { url, years } = seasonNormalsUrl(lat, lon, start, days, today);
  if (!years.length) throw new Error("no complete past window for season normals");
  // Past windows never change, so the result is cached on disk per point, start
  // day, length and year set: an adviser planning many farms (or re-planning
  // one) does not fetch the same 5-year archive again.
  const file = normalsCacheFile(url);
  if (file && existsSync(file)) {
    try {
      return { url, value: JSON.parse(readFileSync(file, "utf8")) as SeasonNormals };
    } catch {
      // unreadable cache entry: fetch again
    }
  }
  const fresh = await fetchNormals(start, days, years, url);
  if (file) {
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(fresh));
    } catch {
      // a read-only disk only costs the cache
    }
  }
  return { url, value: fresh };
}

/**
 * Cache file for one archive URL, or undefined when caching is off:
 * CROPCYCLE_NORMALS_CACHE=off, or under `node --test` (NODE_TEST_CONTEXT) unless
 * a cache directory is named, so stubbed-fetch tests never read real data.
 */
function normalsCacheFile(url: string): string | undefined {
  const dir = process.env.CROPCYCLE_NORMALS_CACHE;
  if (dir === "off" || (!dir && process.env.NODE_TEST_CONTEXT)) return undefined;
  const base = dir || resolve(dirname(fileURLToPath(import.meta.url)), "../../data/cache/normals");
  const key = url.replace(/^https?:\/\/[^?]+\?/, "").replace(/[^A-Za-z0-9.,-]+/g, "_").slice(0, 200);
  return resolve(base, `${key}.json`);
}

async function fetchNormals(start: string, days: number, years: number[], url: string): Promise<SeasonNormals> {
  const s = new Date(start + "T00:00:00Z");
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const d = (await getJson(url, 60_000)).daily;
  const index = new Map<string, number>((d?.time ?? []).map((t: string, i: number) => [t, i]));
  const daily: NormalDay[] = [];
  for (let k = 0; k < days; k++) {
    let tm = 0, tn = 0, p = 0, frost = 0, n = 0;
    for (const y of years) {
      const i = index.get(iso(Date.UTC(y, s.getUTCMonth(), s.getUTCDate()) + k * 86400_000));
      if (i == null) continue;
      const mean = d.temperature_2m_mean[i], min = d.temperature_2m_min[i], pr = d.precipitation_sum[i];
      if (typeof mean !== "number" || typeof min !== "number") continue;
      tm += mean; tn += min; p += typeof pr === "number" ? pr : 0; frost += min <= 0 ? 1 : 0; n++;
    }
    if (!n) throw new Error(`archive has no data for season day ${k}`);
    daily.push({ t_mean_c: r1(tm / n), t_min_c: r1(tn / n), precip_mm: Math.round((p / n) * 100) / 100, frost_prob: Math.round((frost / n) * 100) / 100 });
  }
  return { start, days, years, daily };
}

/** Summary numbers for the first `n` days of a season profile. */
export function summariseNormals(daily: NormalDay[], n: number) {
  const slice = daily.slice(0, n);
  return {
    mean_temp_c: r1(slice.reduce((s, d) => s + d.t_mean_c, 0) / Math.max(1, slice.length)),
    rain_mm: Math.round(slice.reduce((s, d) => s + d.precip_mm, 0)),
    frost_days: r1(slice.reduce((s, d) => s + d.frost_prob, 0)),
  };
}

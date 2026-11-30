// Free, key-less weather fallbacks for the monitor stage (Open-Meteo), mapped
// into the response field names of the Telegraph intents they stand in for,
// plus the storm-risk formula used when STORM_ALERT_GENERAL is not usable and a
// GDELT news search for the pest check.
//
// One Open-Meteo forecast call per run covers today's values, the 72 h outlook
// and the reference value for the Telegraph sanity checks; it is bought once
// as WEATHER_DAILY_DETAIL and the other fallbacks map from that same answer.

export const OPEN_METEO_FORECAST = "https://api.open-meteo.com/v1/forecast";
export const OPEN_METEO_ARCHIVE = "https://archive-api.open-meteo.com/v1/archive";
export const GDELT_DOC = "https://api.gdeltproject.org/api/v2/doc/doc";

export function forecastUrl(lat: number, lon: number): string {
  const q = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: "temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation,weather_code",
    daily:
      "temperature_2m_max,temperature_2m_min,precipitation_sum,relative_humidity_2m_mean,wind_speed_10m_max,wind_gusts_10m_max,weather_code,precipitation_probability_max",
    timezone: "auto",
    forecast_days: "3",
  });
  return `${OPEN_METEO_FORECAST}?${q}`;
}

/** The detail record bought as WEATHER_DAILY_DETAIL: today's values plus the 3-day daily arrays. */
export interface WeatherDetail {
  date: string; // local date of "today" at the farm
  temperature_c: number | null; // current
  temp_max_c: number | null;
  temp_min_c: number | null;
  precip_mm: number | null;
  humidity_pct: number | null; // daily mean
  wind_kmh: number | null; // daily max sustained
  gust_kmh: number | null;
  weather_code: number | null;
  precipitation_probability_pct: number | null;
  daily: { date: string[]; tmax: (number | null)[]; tmin: (number | null)[]; precip: (number | null)[]; gust: (number | null)[]; code: (number | null)[] };
}

export async function fetchJson(url: string, timeoutMs = 30_000): Promise<any> {
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} from ${new URL(url).host}`);
  return res.json();
}

export async function fetchWeatherDetail(lat: number, lon: number): Promise<WeatherDetail> {
  return mapForecast(await fetchJson(forecastUrl(lat, lon)));
}

export function mapForecast(j: any): WeatherDetail {
  const d = j?.daily ?? {};
  const c = j?.current ?? {};
  if (!Array.isArray(d.time) || d.time.length === 0) throw new Error("Open-Meteo answer has no daily data");
  const at = (k: string, i = 0) => num(d[k]?.[i]);
  return {
    date: d.time[0],
    temperature_c: num(c.temperature_2m),
    temp_max_c: at("temperature_2m_max"),
    temp_min_c: at("temperature_2m_min"),
    precip_mm: at("precipitation_sum"),
    humidity_pct: at("relative_humidity_2m_mean") ?? num(c.relative_humidity_2m),
    wind_kmh: at("wind_speed_10m_max"),
    gust_kmh: at("wind_gusts_10m_max"),
    weather_code: at("weather_code"),
    precipitation_probability_pct: at("precipitation_probability_max"),
    daily: {
      date: d.time,
      tmax: (d.temperature_2m_max ?? []).map(num),
      tmin: (d.temperature_2m_min ?? []).map(num),
      precip: (d.precipitation_sum ?? []).map(num),
      gust: (d.wind_gusts_10m_max ?? []).map(num),
      code: (d.weather_code ?? []).map(num),
    },
  };
}

/** WEATHER_CHECK_TEMPERATURE shape. */
export function asCurrentTemperature(w: WeatherDetail): Record<string, unknown> {
  return { temperature_c: w.temperature_c };
}

/** WEATHER_FORECAST_GENERAL shape for a 24 h window. */
export function asForecast(w: WeatherDetail, location: string): Record<string, unknown> {
  return {
    location,
    when: w.date,
    temp_max_c: w.temp_max_c,
    temp_min_c: w.temp_min_c,
    precipitation_probability_pct: w.precipitation_probability_pct,
    condition: w.weather_code != null ? wmoText(w.weather_code) : null,
  };
}

// ---------- storm risk formula (fallback for STORM_ALERT_GENERAL) ----------

/**
 * Storm risk over the forecast days from Open-Meteo daily data. The score is
 * the largest of three 0-1 components:
 *   gust:    (peak gust - 40 km/h) / 60, so 40 km/h = 0, 70 (gale) = 0.5, 100 = 1
 *   rain:    (total precipitation - 20 mm) / 80, so 20 mm = 0, 60 mm = 0.5, 100 mm = 1
 *   thunder: 0.5 for a thunderstorm code (95), 0.8 for thunderstorm with hail (96, 99)
 * Level: < 0.25 LOW, < 0.5 MODERATE, < 0.75 HIGH, else SEVERE.
 * The taking-the-max form means one bad factor is enough, which is how a farmer
 * experiences a storm (hail alone ruins a crop on a calm, dry-ish day).
 */
export function stormFromDaily(w: Pick<WeatherDetail, "daily">, days = 3): Record<string, unknown> {
  const n = Math.min(days, w.daily.date.length);
  const gusts = w.daily.gust.slice(0, n).filter((x): x is number => x != null);
  const rains = w.daily.precip.slice(0, n).filter((x): x is number => x != null);
  const codes = w.daily.code.slice(0, n).filter((x): x is number => x != null);
  if (!gusts.length && !rains.length && !codes.length) throw new Error("no daily data to derive storm risk from");
  const peakGust = gusts.length ? Math.max(...gusts) : null;
  const rain = rains.length ? rains.reduce((s, x) => s + x, 0) : null;
  const gustScore = peakGust != null ? clamp01((peakGust - 40) / 60) : 0;
  const rainScore = rain != null ? clamp01((rain - 20) / 80) : 0;
  const thunderScore = codes.some((c) => c === 96 || c === 99) ? 0.8 : codes.includes(95) ? 0.5 : 0;
  const score = Math.round(Math.max(gustScore, rainScore, thunderScore) * 1000) / 1000;
  return {
    risk_score: score,
    risk_level: stormLevel(score),
    peak_gust_kmh: peakGust,
    precipitation_mm: rain != null ? Math.round(rain * 10) / 10 : null,
    window: `${w.daily.date[0]}..${w.daily.date[n - 1]}`,
    components: { gust: round3(gustScore), rain: round3(rainScore), thunder: thunderScore },
  };
}

export function stormLevel(score: number): "LOW" | "MODERATE" | "HIGH" | "SEVERE" {
  return score < 0.25 ? "LOW" : score < 0.5 ? "MODERATE" : score < 0.75 ? "HIGH" : "SEVERE";
}

// ---------- history (for the GDD backfill) ----------

export interface HistoryDay {
  date: string;
  tmax: number | null;
  tmin: number | null;
  precip_mm: number | null;
  humidity_pct: number | null;
}

/**
 * Daily history from `from` to `to` (inclusive). The archive lags real time by
 * about 5 days, so days in the last week come from the forecast API's
 * `past_days` instead; both are Open-Meteo, same model family.
 */
export async function fetchHistory(lat: number, lon: number, from: string, to: string, today: string): Promise<{ days: HistoryDay[]; urls: string[] }> {
  const daily = "temperature_2m_max,temperature_2m_min,precipitation_sum,relative_humidity_2m_mean";
  const urls: string[] = [];
  const out = new Map<string, HistoryDay>();
  const archiveEnd = minDate(to, shift(today, -6));
  if (from <= archiveEnd) {
    const u = `${OPEN_METEO_ARCHIVE}?${new URLSearchParams({ latitude: String(lat), longitude: String(lon), start_date: from, end_date: archiveEnd, daily, timezone: "auto" })}`;
    urls.push(u);
    for (const d of mapDaily(await fetchJson(u, 60_000))) out.set(d.date, d);
  }
  const recentFrom = from > archiveEnd ? from : shift(archiveEnd, 1);
  if (recentFrom <= to) {
    const past = Math.min(92, Math.max(1, Math.round((Date.parse(today) - Date.parse(recentFrom)) / 86_400_000)));
    const u = `${OPEN_METEO_FORECAST}?${new URLSearchParams({ latitude: String(lat), longitude: String(lon), daily, timezone: "auto", past_days: String(past), forecast_days: "1" })}`;
    urls.push(u);
    for (const d of mapDaily(await fetchJson(u))) if (d.date >= recentFrom && d.date <= to && !out.has(d.date)) out.set(d.date, d);
  }
  return { days: [...out.values()].sort((a, b) => a.date.localeCompare(b.date)), urls };
}

function mapDaily(j: any): HistoryDay[] {
  const d = j?.daily ?? {};
  return (d.time ?? []).map((date: string, i: number) => ({
    date,
    tmax: num(d.temperature_2m_max?.[i]),
    tmin: num(d.temperature_2m_min?.[i]),
    precip_mm: num(d.precipitation_sum?.[i]),
    humidity_pct: num(d.relative_humidity_2m_mean?.[i]),
  }));
}

// ---------- news (fallback for NEWS_SEARCH_GENERAL) ----------

export function gdeltUrl(query: string): string {
  return `${GDELT_DOC}?${new URLSearchParams({ query, mode: "artlist", format: "json", maxrecords: "10", timespan: "14d", sort: "datedesc" })}`;
}

/** GDELT DOC 2.0 article list mapped to NEWS_SEARCH_GENERAL's fields (titles only, no summarising). */
export async function fetchNews(query: string): Promise<Record<string, unknown>> {
  return newsFromGdelt(await fetchJson(gdeltUrl(query)));
}

export function newsFromGdelt(j: any): Record<string, unknown> {
  const arts: any[] = Array.isArray(j?.articles) ? j.articles : [];
  return {
    answer: arts.map((a) => `${a.title} (${a.domain}, ${a.seendate})`).join("\n"),
    result_count: arts.length,
    sources: arts.map((a) => a.url),
    brief: arts.length ? String(arts[0].title).slice(0, 80) : "no matching news in the last 14 days",
  };
}

// ---------- helpers ----------

/** WMO weather interpretation codes in plain words (Open-Meteo docs). */
export function wmoText(code: number): string {
  if (code === 0) return "clear sky";
  if (code <= 3) return "partly cloudy";
  if (code === 45 || code === 48) return "fog";
  if (code >= 51 && code <= 57) return "drizzle";
  if (code >= 61 && code <= 67) return "rain";
  if (code >= 71 && code <= 77) return "snow";
  if (code >= 80 && code <= 82) return "rain showers";
  if (code === 85 || code === 86) return "snow showers";
  if (code === 95) return "thunderstorm";
  if (code === 96 || code === 99) return "thunderstorm with hail";
  return `WMO code ${code}`;
}

function num(x: unknown): number | null {
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const round3 = (x: number) => Math.round(x * 1000) / 1000;
const minDate = (a: string, b: string) => (a < b ? a : b);
function shift(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Observed and recorded weather for CropCycle Farm Signals.
//   WEATHER_CHECK_TEMPERATURE        current air temperature: the median of
//                                    independent readings, the same rule the
//                                    network uses to score this intent
//   WEATHER_FORECAST_VERIFY_GENERAL  a past day's recorded high, low and rain
//                                    from ERA5, cross-checked with NASA POWER
// Every answer names the place it resolved to and each source's own value, so
// a buyer can see why the number is what it is.

import { wmoText } from "../src/fallback/current.js";
import { fetchRetry, MinerError, placeNote, resolvePlace } from "./core.js";

export interface Reading { source: string; value: number; at?: string; url: string }

async function json(url: string, ms = 8_000, fetchImpl: typeof fetch = fetch): Promise<any> {
  const res = await fetchRetry(fetchImpl, url, { headers: { Accept: "application/json" }, timeoutMs: ms });
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  return res.json();
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const r1 = (x: number) => Math.round(x * 10) / 10;

/** Great-circle distance in km. */
export function km(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((bLat - aLat) * rad) / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLon - aLon) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export const openMeteoNowUrl = (lat: number, lon: number, model?: string) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m${model ? `&models=${model}` : ""}`;
export const metarBoxUrl = (lat: number, lon: number) =>
  `https://aviationweather.gov/api/data/metar?bbox=${r1(lat - 0.5)},${r1(lon - 0.5)},${r1(lat + 0.5)},${r1(lon + 0.5)}&format=json`;

/** The nearest airport report within 50 km and 3 hours, or null. */
export function nearestMetar(list: any[], lat: number, lon: number, now = Date.now()): Reading | null {
  let best: { d: number; r: Reading } | null = null;
  for (const m of Array.isArray(list) ? list : []) {
    if (typeof m?.temp !== "number" || typeof m?.lat !== "number" || typeof m?.lon !== "number") continue;
    const at = typeof m.obsTime === "number" ? m.obsTime * 1000 : Date.parse(m.reportTime ?? "");
    if (!Number.isFinite(at) || now - at > 3 * 3600_000) continue;
    const d = km(lat, lon, m.lat, m.lon);
    if (d > 50) continue;
    if (!best || d < best.d) best = { d, r: { source: `METAR ${m.icaoId} (${Math.round(d)} km away)`, value: m.temp, at: new Date(at).toISOString(), url: metarBoxUrl(lat, lon) } };
  }
  return best?.r ?? null;
}

/** Current air temperature: the median of Open-Meteo's best model, ECMWF, and the nearest airport observation. */
export async function temperature(location: string, fetchImpl: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const place = await resolvePlace(location, fetchImpl);
  const om = async (model?: string): Promise<Reading> => {
    const url = openMeteoNowUrl(place.lat, place.lon, model);
    const c = (await json(url, 8_000, fetchImpl))?.current;
    if (typeof c?.temperature_2m !== "number") throw new Error("no current temperature");
    return { source: model ? `Open-Meteo ${model}` : "Open-Meteo best match", value: c.temperature_2m, at: c.time, url };
  };
  const metar = async () => nearestMetar(await json(metarBoxUrl(place.lat, place.lon), 8_000, fetchImpl), place.lat, place.lon);
  const settled = await Promise.allSettled([om(), om("ecmwf_ifs025"), metar()]);
  const readings = settled.flatMap((s) => (s.status === "fulfilled" && s.value ? [s.value] : []));
  if (!readings.length) throw new MinerError("no temperature source answered", 502);
  const value = r1(median(readings.map((r) => r.value)));
  const spread = r1(Math.max(...readings.map((r) => r.value)) - Math.min(...readings.map((r) => r.value)));
  const detail = readings.map((r) => `${r.source} ${r1(r.value)} C`).join(", ");
  const summary = `${placeNote(location, place)} Current air temperature ${value} C: the median of ${readings.length} reading${readings.length > 1 ? "s" : ""} (${detail}; spread ${spread} C).`;
  return { location: place.label, temperature_c: value, temp_c: value, summary, latitude: place.lat, longitude: place.lon, readings, source: readings[0]!.url };
}

// ------------------------------------------------------------------ recorded weather

export interface DayRecord { date: string; tmax: number; tmin: number; precip: number; code: number }

export const era5Url = (lat: number, lon: number, from: string, to: string) =>
  `https://archive-api.open-meteo.com/v1/archive?${new URLSearchParams({ latitude: String(lat), longitude: String(lon), start_date: from, end_date: to, daily: "temperature_2m_max,temperature_2m_min,precipitation_sum,weather_code", timezone: "auto" })}`;
/** Open-Meteo's forecast API also serves the last 92 days from its analysis; used while ERA5 is not yet out. */
export const recentUrl = (lat: number, lon: number, date: string) =>
  `https://api.open-meteo.com/v1/forecast?${new URLSearchParams({ latitude: String(lat), longitude: String(lon), start_date: date, end_date: date, daily: "temperature_2m_max,temperature_2m_min,precipitation_sum,weather_code", timezone: "auto" })}`;
export const powerUrl = (lat: number, lon: number, date: string) =>
  `https://power.larc.nasa.gov/api/temporal/daily/point?${new URLSearchParams({ parameters: "T2M_MAX,T2M_MIN,PRECTOTCORR", community: "AG", longitude: String(lon), latitude: String(lat), start: date.replaceAll("-", ""), end: date.replaceAll("-", ""), format: "JSON" })}`;

export function dailyRecords(j: any): DayRecord[] {
  const d = j?.daily;
  if (!Array.isArray(d?.time)) return [];
  return d.time
    .map((t: string, i: number) => ({ date: t, tmax: d.temperature_2m_max?.[i], tmin: d.temperature_2m_min?.[i], precip: d.precipitation_sum?.[i], code: d.weather_code?.[i] }))
    .filter((r: DayRecord) => [r.tmax, r.tmin, r.precip, r.code].every((x) => typeof x === "number" && Number.isFinite(x)));
}

export function powerDay(j: any, date: string): { tmax: number; tmin: number; precip: number } | null {
  const p = j?.properties?.parameter;
  const k = date.replaceAll("-", "");
  const v = { tmax: p?.T2M_MAX?.[k], tmin: p?.T2M_MIN?.[k], precip: p?.PRECTOTCORR?.[k] };
  return [v.tmax, v.tmin, v.precip].every((x) => typeof x === "number" && x > -900) ? v : null;
}

/** Two records agree: high and low within 3 C, and rain under 1 mm in both or within max(3 mm, 50% of the larger). */
export function agree(a: { tmax: number; tmin: number; precip: number }, b: { tmax: number; tmin: number; precip: number }): boolean {
  const rainOk = (a.precip < 1 && b.precip < 1) || Math.abs(a.precip - b.precip) <= Math.max(3, 0.5 * Math.max(a.precip, b.precip));
  return Math.abs(a.tmax - b.tmax) <= 3 && Math.abs(a.tmin - b.tmin) <= 3 && rainOk;
}

/** "2025-06-14", "2025-06-14T10:00Z" or "14 June 2025" to YYYY-MM-DD; a 400 for anything else. */
export function parseDay(input: string): string {
  const s = input.trim();
  const isoDay = /^(\d{4}-\d{2}-\d{2})/.exec(s)?.[1];
  const t = Date.parse(isoDay ? isoDay + "T00:00:00Z" : s + " UTC");
  if (!Number.isFinite(t)) throw new MinerError(`date is not a date: ${input}`, 400);
  return new Date(t).toISOString().slice(0, 10);
}

/** A past day's recorded weather. ERA5 once published (about 5 days), else Open-Meteo's recent analysis; NASA POWER as a cross-check. */
export async function verify(location: string, dateInput: string, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<Record<string, unknown>> {
  const date = parseDay(dateInput);
  const today = now.toISOString().slice(0, 10);
  if (date >= today) throw new MinerError(`${date} has not finished yet; a forecast is not a record, so this endpoint only answers past days`, 400);
  if (date < "1940-01-01") throw new MinerError("records start on 1940-01-01", 400);
  const place = await resolvePlace(location, fetchImpl);
  const ageDays = (Date.parse(today) - Date.parse(date)) / 86_400_000;
  const useEra5 = ageDays > 6;
  const url = useEra5 ? era5Url(place.lat, place.lon, date, date) : recentUrl(place.lat, place.lon, date);
  const [main, power] = await Promise.allSettled([json(url, 10_000, fetchImpl), json(powerUrl(place.lat, place.lon, date), 7_000, fetchImpl)]);
  const rec = main.status === "fulfilled" ? dailyRecords(main.value).find((d) => d.date === date) : undefined;
  if (!rec) throw new MinerError(`no record for ${date} at ${place.label}`, 502);
  const p = power.status === "fulfilled" ? powerDay(power.value, date) : null;
  const sourceName = useEra5 ? "ERA5 reanalysis (Open-Meteo archive)" : "Open-Meteo analysis (ERA5 not yet published for this day)";
  const check = !p
    ? "NASA POWER has no value for this day yet, so it is not cross-checked."
    : agree(rec, p)
      ? `NASA POWER agrees (high ${r1(p.tmax)} C, low ${r1(p.tmin)} C, ${r1(p.precip)} mm).`
      : `NASA POWER differs (high ${r1(p.tmax)} C, low ${r1(p.tmin)} C, ${r1(p.precip)} mm): treat this day with care.`;
  const condition = wmoText(rec.code);
  const summary = `${placeNote(location, place)} Recorded on ${date}: high ${r1(rec.tmax)} C, low ${r1(rec.tmin)} C, ${r1(rec.precip)} mm, ${condition}. Source: ${sourceName}. ${check}`;
  return {
    location: place.label, date, temp_max_c: r1(rec.tmax), temp_min_c: r1(rec.tmin), precipitation_mm: r1(rec.precip), condition, summary,
    latitude: place.lat, longitude: place.lon, source: url, cross_check: p ? { source: "NASA POWER", ...p, agrees: agree(rec, p) } : null,
  };
}

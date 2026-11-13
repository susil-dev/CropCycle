// Free, key-less air-quality fallback (Open-Meteo Air Quality API, CAMS model),
// mapped to the fields the monitor stage reads for AIR_QUALITY_INDEX_GENERAL.
// That intent publishes no response schema, so these names are ours:
//   aqi = us_aqi (US EPA AQI), pm2_5 and pm10 (ug/m3), ozone (ug/m3), category.

import { fetchJson } from "./current.js";

export const OPEN_METEO_AIR = "https://air-quality-api.open-meteo.com/v1/air-quality";

export function airUrl(lat: number, lon: number): string {
  return `${OPEN_METEO_AIR}?${new URLSearchParams({ latitude: String(lat), longitude: String(lon), current: "us_aqi,pm2_5,pm10,ozone", timezone: "auto" })}`;
}

export async function fetchAir(lat: number, lon: number): Promise<Record<string, unknown>> {
  return mapAir(await fetchJson(airUrl(lat, lon)));
}

export function mapAir(j: any): Record<string, unknown> {
  const c = j?.current ?? {};
  const aqi = typeof c.us_aqi === "number" ? c.us_aqi : null;
  return {
    aqi, // the field name the AIR_QUALITY_INDEX_GENERAL asks are checked on (shared with the plan stage)
    us_aqi: aqi,
    pm2_5: typeof c.pm2_5 === "number" ? c.pm2_5 : null,
    pm10: typeof c.pm10 === "number" ? c.pm10 : null,
    ozone: typeof c.ozone === "number" ? c.ozone : null,
    category: aqi != null ? aqiCategory(aqi) : null,
    observed_at: c.time ?? null,
    source_note: "CAMS model estimate via Open-Meteo, hourly; not a ground-station reading",
  };
}

/** US EPA AQI categories. */
export function aqiCategory(aqi: number): string {
  if (aqi <= 50) return "Good";
  if (aqi <= 100) return "Moderate";
  if (aqi <= 150) return "Unhealthy for sensitive groups";
  if (aqi <= 200) return "Unhealthy";
  if (aqi <= 300) return "Very unhealthy";
  return "Hazardous";
}

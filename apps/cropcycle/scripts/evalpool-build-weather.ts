// Build question pairs for WEATHER_FORECAST_GENERAL and STORM_ALERT_GENERAL
// from real Open-Meteo forecasts. Nothing in a row is written by a model.
//
//   npx tsx scripts/evalpool-build-weather.ts [--rows 60] [--out-dir evalpool/pairs]
//
// Writes evalpool/pairs/WEATHER_FORECAST_GENERAL.jsonl and
// evalpool/pairs/STORM_ALERT_GENERAL.jsonl (+ a .meta.json beside each).
//
// DATA SOURCE  Open-Meteo forecast API, key-less, free for non-commercial use,
//   data licensed CC BY 4.0 (https://open-meteo.com/en/license). One call per
//   row for the stated window (forecast_hours = 24/48/72/120/168), starting at
//   the current UTC hour. The exact URL is the row's provenance.source_url.
//
// HOW A ROW IS MADE
//   prompt    one of ~30 hand-written phrasings per intent, filled with a
//             place from the fixed list below (city, country, crop) and the
//             window. Phrasings are spread so no two prompts are near copies.
//   chosen    a fixed template filled from the API response, in the intent's
//             own field vocabulary (see GET /engine/v1/intents/<INTENT>).
//   rejected  the same template filled with mechanically wrong values:
//             mode A: the real forecast of a different-climate place from the
//                     list for the same window, claimed for the asked place;
//             mode B: the real values moved by a stated large offset
//                     (temperatures 8-15 C, a dry window turned into a heavy
//                     rain one, a wet one into a dry one; storm risk flipped).
//             Mode, offsets and partner place come from a seeded PRNG, so the
//             same API data gives the same file.
//   provenance {"source_kind":"public_api","source_url":"<exact URL>"}
//
// DERIVED VALUES (stated rules, not API fields)
//   condition   plain words for the most frequent WMO weather code in the
//               window; ", thunderstorms likely" if >= 3 hours of codes 95/96/99.
//   storm risk  risk_score = round(max(gust, rain, hourly, thunder), 2) with
//                 gust    = clamp((peak_gust_kmh - 30) / 90)     30 km/h -> 0, 120 km/h -> 1
//                 rain    = clamp(total_precip_mm / 100)         100 mm in the window -> 1
//                 hourly  = clamp(max_hourly_precip_mm / 25)     25 mm in one hour -> 1
//                 thunder = 0 if no thunderstorm hour else min(0.6, 0.25 + 0.05 * hours)
//               risk_level: < 0.25 LOW, < 0.5 MODERATE, < 0.75 HIGH, else SEVERE.
//               This is our rule, not an official warning level.
//
// FORECASTS AGE: every row is correct as of the build time written to the
// .meta.json. A row is a question with a known-good answer at that moment, not
// a statement about tomorrow's weather.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { appRoot } from "../src/config.js";
import { fetchJson, seeded, sleep, validateRows, writeJsonl, assignPrompts } from "../src/evalpool.js";

export type Climate =
  | "tropical-wet" | "tropical-savanna" | "arid" | "semi-arid" | "mediterranean" | "oceanic"
  | "humid-subtropical" | "continental" | "subarctic" | "highland";

export interface Loc { city: string; country: string; lat: number; lon: number; climate: Climate; crop: string }

// Farming regions, spread over every inhabited continent and the main climates.
export const LOCATIONS: Loc[] = [
  { city: "Des Moines", country: "United States", lat: 41.59, lon: -93.62, climate: "continental", crop: "corn" },
  { city: "Fresno", country: "United States", lat: 36.74, lon: -119.79, climate: "mediterranean", crop: "almonds" },
  { city: "Saskatoon", country: "Canada", lat: 52.13, lon: -106.67, climate: "continental", crop: "canola" },
  { city: "Lincoln", country: "United States", lat: 40.81, lon: -96.70, climate: "continental", crop: "soybeans" },
  { city: "Culiacan", country: "Mexico", lat: 24.81, lon: -107.39, climate: "semi-arid", crop: "tomatoes" },
  { city: "Salinas", country: "United States", lat: 36.68, lon: -121.66, climate: "mediterranean", crop: "lettuce" },
  { city: "Fargo", country: "United States", lat: 46.88, lon: -96.79, climate: "continental", crop: "spring wheat" },
  { city: "Lubbock", country: "United States", lat: 33.58, lon: -101.86, climate: "semi-arid", crop: "cotton" },
  { city: "Baton Rouge", country: "United States", lat: 30.45, lon: -91.15, climate: "humid-subtropical", crop: "sugarcane" },
  { city: "Rosario", country: "Argentina", lat: -32.95, lon: -60.64, climate: "humid-subtropical", crop: "soybeans" },
  { city: "Cuiaba", country: "Brazil", lat: -15.60, lon: -56.10, climate: "tropical-savanna", crop: "soybeans" },
  { city: "Londrina", country: "Brazil", lat: -23.31, lon: -51.16, climate: "humid-subtropical", crop: "coffee" },
  { city: "Mendoza", country: "Argentina", lat: -32.89, lon: -68.84, climate: "arid", crop: "grapes" },
  { city: "Talca", country: "Chile", lat: -35.43, lon: -71.66, climate: "mediterranean", crop: "cherries" },
  { city: "Ica", country: "Peru", lat: -14.07, lon: -75.73, climate: "arid", crop: "asparagus" },
  { city: "Santa Cruz de la Sierra", country: "Bolivia", lat: -17.78, lon: -63.18, climate: "tropical-savanna", crop: "sorghum" },
  { city: "Manizales", country: "Colombia", lat: 5.07, lon: -75.52, climate: "highland", crop: "coffee" },
  { city: "Orleans", country: "France", lat: 47.90, lon: 1.91, climate: "oceanic", crop: "wheat" },
  { city: "Lleida", country: "Spain", lat: 41.62, lon: 0.62, climate: "semi-arid", crop: "peaches" },
  { city: "Foggia", country: "Italy", lat: 41.46, lon: 15.55, climate: "mediterranean", crop: "durum wheat" },
  { city: "Debrecen", country: "Hungary", lat: 47.53, lon: 21.63, climate: "continental", crop: "sunflowers" },
  { city: "Poznan", country: "Poland", lat: 52.41, lon: 16.93, climate: "continental", crop: "rye" },
  { city: "Norwich", country: "United Kingdom", lat: 52.63, lon: 1.30, climate: "oceanic", crop: "sugar beet" },
  { city: "Seville", country: "Spain", lat: 37.39, lon: -5.98, climate: "mediterranean", crop: "olives" },
  { city: "Aarhus", country: "Denmark", lat: 56.16, lon: 10.20, climate: "oceanic", crop: "barley" },
  { city: "Cluj-Napoca", country: "Romania", lat: 46.77, lon: 23.59, climate: "continental", crop: "maize" },
  { city: "Nakuru", country: "Kenya", lat: -0.30, lon: 36.07, climate: "highland", crop: "maize" },
  { city: "Kano", country: "Nigeria", lat: 12.00, lon: 8.52, climate: "semi-arid", crop: "millet" },
  { city: "Kumasi", country: "Ghana", lat: 6.69, lon: -1.62, climate: "tropical-wet", crop: "cocoa" },
  { city: "Bloemfontein", country: "South Africa", lat: -29.12, lon: 26.21, climate: "semi-arid", crop: "maize" },
  { city: "Wad Madani", country: "Sudan", lat: 14.40, lon: 33.52, climate: "arid", crop: "sorghum" },
  { city: "Bahir Dar", country: "Ethiopia", lat: 11.59, lon: 37.39, climate: "highland", crop: "teff" },
  { city: "Mbeya", country: "Tanzania", lat: -8.90, lon: 33.46, climate: "highland", crop: "coffee" },
  { city: "Lusaka", country: "Zambia", lat: -15.39, lon: 28.32, climate: "tropical-savanna", crop: "maize" },
  { city: "Marrakesh", country: "Morocco", lat: 31.63, lon: -8.00, climate: "arid", crop: "citrus" },
  { city: "Kisumu", country: "Kenya", lat: -0.09, lon: 34.77, climate: "tropical-savanna", crop: "sugarcane" },
  { city: "Ludhiana", country: "India", lat: 30.90, lon: 75.86, climate: "humid-subtropical", crop: "wheat" },
  { city: "Nagpur", country: "India", lat: 21.15, lon: 79.09, climate: "tropical-savanna", crop: "cotton" },
  { city: "Thanjavur", country: "India", lat: 10.79, lon: 79.14, climate: "tropical-savanna", crop: "rice" },
  { city: "Faisalabad", country: "Pakistan", lat: 31.42, lon: 73.08, climate: "semi-arid", crop: "wheat" },
  { city: "Can Tho", country: "Vietnam", lat: 10.03, lon: 105.78, climate: "tropical-wet", crop: "rice" },
  { city: "Nakhon Ratchasima", country: "Thailand", lat: 14.98, lon: 102.10, climate: "tropical-savanna", crop: "cassava" },
  { city: "Harbin", country: "China", lat: 45.80, lon: 126.53, climate: "continental", crop: "soybeans" },
  { city: "Zhengzhou", country: "China", lat: 34.75, lon: 113.62, climate: "humid-subtropical", crop: "winter wheat" },
  { city: "Mymensingh", country: "Bangladesh", lat: 24.75, lon: 90.40, climate: "tropical-wet", crop: "jute" },
  { city: "Tashkent", country: "Uzbekistan", lat: 41.30, lon: 69.24, climate: "semi-arid", crop: "cotton" },
  { city: "Konya", country: "Turkey", lat: 37.87, lon: 32.48, climate: "semi-arid", crop: "wheat" },
  { city: "Medan", country: "Indonesia", lat: 3.59, lon: 98.67, climate: "tropical-wet", crop: "oil palm" },
  { city: "Bogor", country: "Indonesia", lat: -6.60, lon: 106.80, climate: "tropical-wet", crop: "cabbage" },
  { city: "Obihiro", country: "Japan", lat: 42.92, lon: 143.20, climate: "continental", crop: "potatoes" },
  { city: "Wagga Wagga", country: "Australia", lat: -35.12, lon: 147.37, climate: "humid-subtropical", crop: "wheat" },
  { city: "Toowoomba", country: "Australia", lat: -27.56, lon: 151.95, climate: "humid-subtropical", crop: "barley" },
  { city: "Hamilton", country: "New Zealand", lat: -37.79, lon: 175.28, climate: "oceanic", crop: "maize silage" },
  { city: "Northam", country: "Australia", lat: -31.65, lon: 116.67, climate: "mediterranean", crop: "wheat" },
  { city: "Griffith", country: "Australia", lat: -34.29, lon: 146.04, climate: "semi-arid", crop: "rice" },
  { city: "Oulu", country: "Finland", lat: 65.01, lon: 25.47, climate: "subarctic", crop: "oats" },
  { city: "Fairbanks", country: "United States", lat: 64.84, lon: -147.72, climate: "subarctic", crop: "barley" },
  { city: "Peace River", country: "Canada", lat: 56.23, lon: -117.29, climate: "subarctic", crop: "canola" },
  { city: "Ulaanbaatar", country: "Mongolia", lat: 47.89, lon: 106.91, climate: "continental", crop: "wheat" },
  { city: "Akureyri", country: "Iceland", lat: 65.68, lon: -18.10, climate: "subarctic", crop: "hay" },
];

export const WINDOWS = [24, 48, 72, 120, 168] as const;

export interface Hourly {
  time: string[];
  temperature_2m: number[];
  precipitation: number[];
  precipitation_probability: (number | null)[];
  wind_speed_10m: number[];
  wind_gusts_10m: number[];
  weather_code: number[];
}

export interface Stats {
  w: number;
  start: string; // UTC hour of the first hour in the window, "YYYY-MM-DDTHH:00"
  end: string;
  tmax: number;
  tmin: number;
  precipMm: number;
  precipProb: number; // peak, %
  wind: number; // peak 10 m wind, km/h
  gust: number; // peak gust, km/h
  maxHourlyMm: number;
  thunderHours: number;
  code: number; // most frequent WMO code
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));

export const forecastUrl = (loc: Loc, w: number) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}` +
  `&hourly=temperature_2m,precipitation,precipitation_probability,wind_speed_10m,wind_gusts_10m,weather_code` +
  `&forecast_hours=${w}&timezone=GMT&wind_speed_unit=kmh`;

export function windowStats(h: Hourly, w: number): Stats {
  const n = Math.min(w, h.time.length);
  if (n < w) throw new Error(`only ${n} of ${w} hours returned`);
  const sl = <T,>(a: T[]) => a.slice(0, n);
  const t = sl(h.temperature_2m), p = sl(h.precipitation), g = sl(h.wind_gusts_10m), ws = sl(h.wind_speed_10m), c = sl(h.weather_code);
  const pp = sl(h.precipitation_probability).filter((x): x is number => x !== null);
  const freq = new Map<number, number>();
  for (const k of c) freq.set(k, (freq.get(k) ?? 0) + 1);
  // most frequent code; ties go to the higher (more significant) code
  const code = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  return {
    w,
    start: h.time[0],
    end: h.time[n - 1],
    tmax: r1(Math.max(...t)),
    tmin: r1(Math.min(...t)),
    precipMm: r1(p.reduce((a, b) => a + b, 0)),
    precipProb: pp.length ? Math.round(Math.max(...pp)) : 0,
    wind: Math.round(Math.max(...ws)),
    gust: Math.round(Math.max(...g)),
    maxHourlyMm: r1(Math.max(...p)),
    thunderHours: c.filter((k) => k === 95 || k === 96 || k === 99).length,
    code,
  };
}

const WMO: Record<number, string> = {
  0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog",
  51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "heavy freezing drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "heavy freezing rain",
  71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains",
  80: "light rain showers", 81: "rain showers", 82: "violent rain showers", 85: "snow showers", 86: "heavy snow showers",
  95: "thunderstorm", 96: "thunderstorm with hail", 99: "thunderstorm with heavy hail",
};

export function conditionText(code: number, thunderHours: number): string {
  const base = WMO[code] ?? `weather code ${code}`;
  return thunderHours >= 3 && ![95, 96, 99].includes(code) ? `${base}, thunderstorms likely` : base;
}

export type RiskLevel = "LOW" | "MODERATE" | "HIGH" | "SEVERE";
export function riskLevel(score: number): RiskLevel {
  return score < 0.25 ? "LOW" : score < 0.5 ? "MODERATE" : score < 0.75 ? "HIGH" : "SEVERE";
}
export function stormRisk(s: Pick<Stats, "gust" | "precipMm" | "maxHourlyMm" | "thunderHours">): { score: number; level: RiskLevel } {
  const gust = clamp((s.gust - 30) / 90);
  const rain = clamp(s.precipMm / 100);
  const hourly = clamp(s.maxHourlyMm / 25);
  const thunder = s.thunderHours > 0 ? Math.min(0.6, 0.25 + 0.05 * s.thunderHours) : 0;
  const score = Math.round(Math.max(gust, rain, hourly, thunder) * 100) / 100;
  return { score, level: riskLevel(score) };
}

// ---- the answers (what chosen / rejected say)

export interface ForecastAnswer { tmax: number; tmin: number; pp: number; condition: string; precipMm: number; wind: number; gust: number }
export interface StormAnswer { level: RiskLevel; score: number; gust: number; precipMm: number; thunderHours: number; maxHourlyMm: number }

export const forecastAnswer = (s: Stats): ForecastAnswer => ({
  tmax: s.tmax, tmin: s.tmin, pp: s.precipProb, condition: conditionText(s.code, s.thunderHours), precipMm: s.precipMm, wind: s.wind, gust: s.gust,
});
export const stormAnswer = (s: Stats): StormAnswer => ({ ...stormRisk(s), gust: s.gust, precipMm: s.precipMm, thunderHours: s.thunderHours, maxHourlyMm: s.maxHourlyMm });

const hourLabel = (iso: string) => iso.replace("T", " ") + " UTC";

export function forecastText(loc: Loc, s: Stats, a: ForecastAnswer): string {
  return (
    `${loc.city}, ${loc.country}, next ${s.w} hours (${hourLabel(s.start)} to ${hourLabel(s.end)}): ` +
    `temp_max_c ${a.tmax}, temp_min_c ${a.tmin}, precipitation_probability_pct ${a.pp}, condition ${a.condition}. ` +
    `Total precipitation ${a.precipMm} mm; wind up to ${a.wind} km/h with gusts to ${a.gust} km/h.`
  );
}

export function stormText(loc: Loc, s: Stats, a: StormAnswer): string {
  return (
    `${loc.city}, ${loc.country}, window next ${s.w} hours (${hourLabel(s.start)} to ${hourLabel(s.end)}): ` +
    `risk_level ${a.level}, risk_score ${a.score.toFixed(2)}, peak_gust_kmh ${a.gust}, precipitation_mm ${a.precipMm}. ` +
    `Thunderstorm hours in the window: ${a.thunderHours}; heaviest hour ${a.maxHourlyMm} mm.`
  );
}

// ---- mechanically wrong answers

const between = (rng: () => number, lo: number, hi: number) => lo + rng() * (hi - lo);

// Mode B for forecasts: temperatures moved 8-15 C, in the direction that keeps
// the wrong value believable for the place (hot places move down, cold places
// up; never above 44 C or below -35 C), a dry window made heavy rain, a wet
// one made dry and clear.
export function shiftForecast(real: ForecastAnswer, rng: () => number): ForecastAnswer {
  const off = r1(between(rng, 8, 15));
  let dir = real.tmax >= 28 ? -1 : real.tmax <= 8 ? 1 : rng() < 0.5 ? 1 : -1;
  if (real.tmax + dir * off > 44 || real.tmin + dir * off < -35) dir = -dir;
  const wet = real.precipMm >= 1;
  return {
    tmax: r1(real.tmax + dir * off),
    tmin: r1(real.tmin + dir * off),
    pp: wet ? Math.round(between(rng, 0, 5)) : Math.round(between(rng, 90, 100)),
    condition: wet ? "clear sky" : "heavy rain",
    precipMm: wet ? 0 : r1(between(rng, 25, 60)),
    wind: real.wind,
    gust: real.gust,
  };
}

// Mode B for storms: a calm window becomes a HIGH-risk one (gusts 65-95 km/h,
// 30-70 mm, a few thunderstorm hours), a stormy one becomes LOW.
export function shiftStorm(real: StormAnswer, rng: () => number): StormAnswer {
  if (real.score < 0.5) {
    const score = r2(between(rng, 0.55, 0.74));
    return { level: riskLevel(score), score, gust: Math.round(between(rng, 65, 95)), precipMm: r1(between(rng, 30, 70)), thunderHours: Math.round(between(rng, 3, 8)), maxHourlyMm: r1(between(rng, 8, 16)) };
  }
  const score = r2(between(rng, 0.05, 0.15));
  return { level: riskLevel(score), score, gust: Math.round(between(rng, 12, 25)), precipMm: r1(between(rng, 0, 1.5)), thunderHours: 0, maxHourlyMm: r1(between(rng, 0, 0.4)) };
}
const r2 = (x: number) => Math.round(x * 100) / 100;

// ---- prompts

export interface Ctx { city: string; country: string; crop: string; w: number }
const daysPhrase = (w: number) => (w % 24 === 0 ? `${w / 24} day${w === 24 ? "" : "s"}` : `${w} hours`);
type Tpl = (c: Ctx) => string;

export const FORECAST_TEMPLATES: Tpl[] = [
  (c) => `What is the weather forecast for ${c.city}, ${c.country} over the next ${c.w} hours?`,
  (c) => `What is the ${c.w}-hour weather forecast for ${c.city}, ${c.country}, including temperature, precipitation probability, and wind speed?`,
  (c) => `Give me the expected high and low temperatures and the chance of rain in ${c.city}, ${c.country} for the next ${c.w} hours.`,
  (c) => `I grow ${c.crop} near ${c.city}, ${c.country}. How will the weather look over the coming ${c.w} hours: temperatures, rain and wind?`,
  (c) => `Will it rain in ${c.city}, ${c.country} during the next ${c.w} hours? Include the temperature range.`,
  (c) => `Forecast for ${c.city} (${c.country}), window: next ${c.w} hours. Highs, lows, rain chance and conditions please.`,
  (c) => `How hot and how wet will ${c.city}, ${c.country} be over the next ${c.w} hours?`,
  (c) => `What should a farmer in ${c.city}, ${c.country} expect from the weather over the next ${c.w} hours: temperature range, precipitation and general conditions?`,
  (c) => `Looking ahead ${c.w} hours from now, what are the daytime high, the overnight low and the sky conditions in ${c.city}, ${c.country}?`,
  (c) => `Tell me the weather outlook for ${c.city}, ${c.country} through the next ${daysPhrase(c.w)} (${c.w} hours).`,
  (c) => `Planning to spray ${c.crop} around ${c.city}, ${c.country}: what are the temperature, rain chance and conditions expected during the next ${c.w} hours?`,
  (c) => `Quick forecast check for ${c.city}, ${c.country}: next ${c.w} hours, temperature highs and lows plus any rain.`,
  (c) => `Can you summarise upcoming weather for ${c.city}, ${c.country} for the next ${c.w} hours, with peak rain probability and the expected conditions?`,
  (c) => `What maximum and minimum temperature is forecast for ${c.city}, ${c.country} in the ${c.w} hours ahead, and will it be wet or dry?`,
  (c) => `For harvest scheduling near ${c.city}, ${c.country}, what does the ${c.w}-hour forecast say about rain, heat and sky conditions?`,
  (c) => `${c.city}, ${c.country}: ${c.w}-hour outlook please. Temperature range, precipitation odds, general conditions.`,
  (c) => `How cold will it get and how warm will it be in ${c.city}, ${c.country} during the next ${c.w} hours, and is precipitation expected?`,
  (c) => `We're irrigating ${c.crop} fields outside ${c.city}, ${c.country}. Is rain expected in the next ${c.w} hours, and what temperatures should we plan for?`,
  (c) => `Over the next ${c.w} hours, what weather is expected at ${c.city}, ${c.country}? I need temperature extremes, the likelihood of precipitation and a plain-words condition.`,
  (c) => `What's the short-range forecast (${c.w} hours) for the ${c.crop} growing area around ${c.city}, ${c.country}?`,
  (c) => `Please forecast ${c.city}, ${c.country} for the coming ${c.w} hours: max temp, min temp, precipitation probability, conditions.`,
  (c) => `Will conditions in ${c.city}, ${c.country} stay dry over the next ${c.w} hours, and how warm will the days and nights be?`,
  (c) => `Weather forecast ${c.city} ${c.country} next ${c.w}h: temperatures, rain chance, sky.`,
  (c) => `A buyer is visiting farms near ${c.city}, ${c.country} within the next ${c.w} hours. What weather should they expect: temperatures, rain, and overall conditions?`,
  (c) => `What is the expected weather in ${c.city}, ${c.country} for the following ${c.w} hours: high, low, chance of precipitation and a one-phrase condition?`,
  (c) => `Check the forecast for ${c.city}, ${c.country}: next ${c.w} hours. Will temperatures stay mild, and how likely is precipitation?`,
  (c) => `What does the ${c.w}-hour weather outlook for ${c.city}, ${c.country} look like for outdoor field work?`,
  (c) => `Give a ${c.w}-hour forecast summary for ${c.city}, ${c.country}.`,
  (c) => `Is a wet spell coming to ${c.city}, ${c.country}? Forecast window ${c.w} hours, with temperatures and conditions.`,
  (c) => `My ${c.crop} near ${c.city}, ${c.country} is at a sensitive stage. What will the weather do over the next ${c.w} hours?`,
];

export const STORM_TEMPLATES: Tpl[] = [
  (c) => `What is the storm risk in ${c.city}, ${c.country} over the next ${c.w} hours?`,
  (c) => `Is there a storm or severe-weather warning likely for ${c.city}, ${c.country} within the next ${c.w} hours?`,
  (c) => `How strong could the wind gusts get in ${c.city}, ${c.country} during the next ${c.w} hours, and is there a risk of damaging storms?`,
  (c) => `Assess the severe weather risk for ${c.city}, ${c.country} over the next ${c.w} hours: gusts, heavy rain, thunderstorms.`,
  (c) => `Should farmers growing ${c.crop} around ${c.city}, ${c.country} expect storm damage in the next ${c.w} hours?`,
  (c) => `Rate the chance of disruptive storms near ${c.city}, ${c.country} across the next ${c.w} hours (LOW, MODERATE, HIGH or SEVERE).`,
  (c) => `Are high winds or a storm system expected at ${c.city}, ${c.country} in the next ${c.w} hours?`,
  (c) => `Give me a storm alert assessment for ${c.city}, ${c.country}, window ${c.w} hours: risk level, peak gust and total rain.`,
  (c) => `Any thunderstorm or gale danger over ${c.city}, ${c.country} in the coming ${c.w} hours?`,
  (c) => `We need to decide whether to move livestock and equipment near ${c.city}, ${c.country}: how risky is the storm outlook for the next ${c.w} hours?`,
  (c) => `Check upcoming storm activity for ${c.city}, ${c.country}, ${c.w} hours ahead.`,
  (c) => `What is the peak wind gust and total precipitation expected in ${c.city}, ${c.country} within ${c.w} hours, and does that add up to a storm risk?`,
  (c) => `Is a damaging windstorm or heavy-rain event forecast for ${c.city}, ${c.country} over the next ${daysPhrase(c.w)}?`,
  (c) => `How likely is severe weather to disrupt harvest work around ${c.city}, ${c.country} in the next ${c.w} hours?`,
  (c) => `Storm watch: ${c.city}, ${c.country}, next ${c.w} hours. Risk grade, strongest gust, rainfall?`,
  (c) => `Does ${c.city}, ${c.country} face any storm disruption risk during the next ${c.w} hours? Give a 0-1 risk score.`,
  (c) => `We have ${c.crop} harvest crews working near ${c.city}, ${c.country}: is a storm coming within ${c.w} hours?`,
  (c) => `Report the wind and rain extremes and the overall storm risk for ${c.city}, ${c.country} through the next ${c.w} hours.`,
  (c) => `Will a severe weather system reach ${c.city}, ${c.country} in the next ${c.w} hours?`,
  (c) => `Storm risk outlook for ${c.city}, ${c.country}: ${c.w}-hour window.`,
  (c) => `Could gusts or flooding rain hit ${c.city}, ${c.country} in the next ${c.w} hours? How serious would the disruption be?`,
  (c) => `Our grain trucks leave ${c.city}, ${c.country} within the next ${c.w} hours. Is there storm risk on the weather side?`,
  (c) => `Tell me how stormy the next ${c.w} hours look for ${c.city}, ${c.country}.`,
  (c) => `Flag any severe wind, hail or thunderstorm risk for ${c.city}, ${c.country} during the next ${c.w} hours.`,
];

// ---- main

interface Fetched { loc: Loc; hourly168: Hourly }

async function fetchAll(locs: Loc[]): Promise<Fetched[]> {
  const out: Fetched[] = [];
  for (const loc of locs) {
    const body = await fetchJson(forecastUrl(loc, 168));
    out.push({ loc, hourly168: body.hourly });
    await sleep(120);
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name: string, d: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : d; };
  const nRows = Math.min(Number(opt("--rows", "60")), LOCATIONS.length);
  const outDir = resolve(appRoot, opt("--out-dir", "evalpool/pairs"));
  const locs = LOCATIONS.slice(0, nRows);
  const builtAt = new Date().toISOString();

  console.log(`fetching 168 h forecasts for ${locs.length} places (used for wrong-place answers)...`);
  const base = await fetchAll(locs);

  // Per intent: the window for each place, the exact call for that window, the stats.
  const build = async (intent: "WEATHER_FORECAST_GENERAL" | "STORM_ALERT_GENERAL", windowOffset: number, seed: number) => {
    const rng = seeded(seed);
    const kind = intent === "WEATHER_FORECAST_GENERAL" ? "forecast" : "storm";
    const rows: unknown[] = [];
    const modes = { A: 0, B: 0 };
    const items = [];
    for (let i = 0; i < locs.length; i++) {
      const loc = locs[i];
      const w = WINDOWS[(i + windowOffset) % WINDOWS.length];
      const url = forecastUrl(loc, w);
      const body = await fetchJson(url);
      items.push({ i, loc, w, url, stats: windowStats(body.hourly as Hourly, w) });
      await sleep(120);
    }
    const templates = kind === "forecast" ? FORECAST_TEMPLATES : STORM_TEMPLATES;
    const prompts = assignPrompts<Ctx>(templates, items.map((x) => ({ city: x.loc.city, country: x.loc.country, crop: x.loc.crop, w: x.w })), rng);

    items.forEach((it, idx) => {
      const real = kind === "forecast" ? forecastAnswer(it.stats) : stormAnswer(it.stats);
      // partner places for mode A: a different climate, same window, clearly different numbers
      const partners = base
        .filter((b) => b.loc.climate !== it.loc.climate)
        .map((b) => ({ loc: b.loc, s: windowStats(b.hourly168, it.w) }))
        .filter((p) =>
          kind === "forecast"
            ? Math.abs(p.s.tmax - it.stats.tmax) <= 22 && (Math.abs(p.s.tmax - it.stats.tmax) >= 7 || (p.s.precipMm >= 1) !== (it.stats.precipMm >= 1))
            : Math.abs(stormRisk(p.s).score - (real as StormAnswer).score) >= 0.3,
        );
      const useA = partners.length > 0 && rng() < 0.5;
      let wrong: string;
      if (useA) {
        const p = partners[Math.floor(rng() * partners.length)];
        const sameWindow = { ...p.s };
        wrong = kind === "forecast" ? forecastText(it.loc, it.stats, forecastAnswer(sameWindow)) : stormText(it.loc, it.stats, stormAnswer(sameWindow));
        modes.A++;
      } else {
        wrong = kind === "forecast" ? forecastText(it.loc, it.stats, shiftForecast(real as ForecastAnswer, rng)) : stormText(it.loc, it.stats, shiftStorm(real as StormAnswer, rng));
        modes.B++;
      }
      const chosen = kind === "forecast" ? forecastText(it.loc, it.stats, real as ForecastAnswer) : stormText(it.loc, it.stats, real as StormAnswer);
      rows.push({
        prompt: prompts[idx],
        chosen,
        rejected: wrong,
        label_kind: "preference_pair",
        provenance: { source_kind: "public_api", source_url: it.url },
      });
    });

    const v = validateRows(intent, rows);
    const file = `${outDir}/${intent}.jsonl`;
    writeJsonl(file, rows);
    writeFileSync(`${outDir}/${intent}.meta.json`, JSON.stringify({
      intent, built_at: builtAt, generator: "scripts/evalpool-build-weather.ts", rows: rows.length,
      source: "Open-Meteo forecast API (CC BY 4.0)", rejected_modes: modes,
      most_similar_prompts: v.mostSimilar, validation_ok: v.ok, warnings: v.warnings.length,
    }, null, 2) + "\n");
    console.log(`${intent}: ${rows.length} rows -> ${file}`);
    console.log(`  rejected: ${modes.A} other-place, ${modes.B} shifted; most similar prompts ${v.mostSimilar ? (v.mostSimilar.similarity * 100).toFixed(0) + "%" : "n/a"}; validation ${v.ok ? "OK" : "FAILED"}, ${v.warnings.length} warnings`);
    for (const e of v.errors.slice(0, 10)) console.log(`  error row ${e.row} ${e.code}: ${e.message}`);
    return rows;
  };

  await build("WEATHER_FORECAST_GENERAL", 0, 20261112);
  await build("STORM_ALERT_GENERAL", 2, 20261113);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

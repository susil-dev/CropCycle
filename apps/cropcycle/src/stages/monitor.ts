// Stage 2, Monitor: the once-a-day weather record with alerts and crop-stage
// tracking (runDaily), and crop-photo diagnosis with remedies (analyzePhoto).
//
// Every outside value comes through buy(): Telegraph when it can be paid and
// its answer passes the field and sanity checks, otherwise a free public API
// (Open-Meteo, GDELT). Decisions (stage, alerts, diagnosis mapping) are the
// pure functions in engine/ and vision/, applied to those values.

import { addAlert, db, getFarm, latestReport, listAlerts, saveReport } from "../db.js";
import { cropById, crops as allCrops, diseases as allDiseases } from "../data/index.js";
import { buy, rawAqi, totalCost } from "../gateway.js";
import type { Bought, CropRule, DailyReport, DiseaseRule, Farm, PhotoReport } from "../types.js";
import { dedupeAlerts, evaluateAlerts, type Alert, type DayRecord } from "../engine/alerts.js";
import { accumulateDev, addDays, boundedStage, dailyGdd, daysBetween, estimateHarvest, PHOTOPERIOD, projectMaturity, upperCutoff } from "../engine/gdd.js";
import { isRealDate } from "../dates.js";
import { assertedMention } from "../vision/match.js";
import { seasonNormals, seasonNormalsUrl } from "../fallback/weather.js";
import { fetchAir, airUrl } from "../fallback/air.js";
import {
  asCurrentTemperature,
  asForecast,
  fetchHistory,
  fetchNews,
  fetchWeatherDetail,
  forecastUrl,
  gdeltUrl,
  stormFromDaily,
  type WeatherDetail,
} from "../fallback/current.js";
import { loadImage } from "../vision/image.js";
import { runChain, type ChainResult } from "../vision/index.js";
import type { VisionProvider } from "../vision/types.js";

/**
 * A deterministic WEATHER_CHECK_TEMPERATURE answer more than this far from the
 * Open-Meteo reading is rejected. Two good sources for the same place and hour
 * rarely differ by more than 3-4 C; 8 C leaves room for station-vs-grid and
 * timing differences while catching wrong-place or wrong-unit answers
 * (Fahrenheit, a city with the same name elsewhere).
 */
export const TEMP_AGREEMENT_C = 8;
/** Plausible air temperature at a farm, C. */
export const TEMP_RANGE_C: [number, number] = [-60, 60];
/** Pest news is searched at most this often per farm. */
export const PEST_NEWS_EVERY_HOURS = 72;
/** Days of weather log the alert rules look back over. */
const HISTORY_DAYS = 40;
/** Longest backfill, in days (a crop older than this is tracked from the last 400 days only). */
const MAX_BACKFILL_DAYS = 400;

export interface DailyOptions {
  /** Override the farm-local date (tests). */
  today?: string;
  /** Override the rule database (tests). */
  crops?: CropRule[];
  diseases?: DiseaseRule[];
}

type CropStage = NonNullable<DailyReport["crop_stage"]>;

export async function runDaily(farmId: number, opts: DailyOptions = {}): Promise<DailyReport> {
  const farm = getFarm(farmId);
  if (!farm) throw new Error(`farm ${farmId} not found`);
  const today = opts.today ?? farmLocalDate(farm);
  const crop = findCrop(farm.current_crop, opts.crops);
  const notes: string[] = [];
  const evidence: Bought[] = [];
  const base = { farmId, stage: "monitor" as const };
  const sinceMidnight = hoursSinceLocalMidnight(farm.lon);
  const latlon = `${round2(farm.lat)},${round2(farm.lon)}`;

  // 1) Open-Meteo detail first: it is the free fallback for the weather intents
  //    and the reference value their sanity checks compare against.
  const detailB = await buy("WEATHER_DAILY_DETAIL", { location: latlon, date: today }, {
    ...base,
    quoteOnly: true,
    need: ["temp_max_c", "temp_min_c"],
    fallback: { provider: "Open-Meteo forecast", url: forecastUrl(farm.lat, farm.lon), fetch: async () => ({ ...(await fetchWeatherDetail(farm.lat, farm.lon)) }) },
  });
  evidence.push(detailB);
  const detail = detailB.trusted ? (detailB.value as unknown as WeatherDetail) : undefined;
  if (!detail) notes.push(`Open-Meteo detail unavailable (${detailB.note ?? detailB.mode}): no rain, humidity or wind for today, and no reference for the Telegraph sanity checks.`);
  const getDetail = async () => detail ?? (await fetchWeatherDetail(farm.lat, farm.lon));

  // 2) The Telegraph intents, in parallel, each with a free fallback.
  const ref = detail;
  const pestPlan = crop && farm.sown_on ? pestNewsPlan(farm, crop) : undefined;
  const [tempB, fcB, stormB, airB, newsB] = await Promise.all([
    buy("WEATHER_CHECK_TEMPERATURE", { location: latlon }, {
      ...base,
      need: ["temperature_c"],
      maxAgeHours: sinceMidnight,
      sanity: (v) => checkTemp(num(v.temperature_c), ref?.temperature_c ?? null, "temperature_c"),
      fallback: { provider: "Open-Meteo forecast (current)", url: forecastUrl(farm.lat, farm.lon), fetch: async () => asCurrentTemperature(await getDetail()) },
    }),
    buy("WEATHER_FORECAST_GENERAL", { location: farm.location, window_hours: 24 }, {
      ...base,
      need: ["temp_max_c", "temp_min_c"],
      maxAgeHours: sinceMidnight,
      sanity: (v) => {
        const hi = num(v.temp_max_c);
        const lo = num(v.temp_min_c);
        if (hi != null && lo != null && hi < lo) return `temp_max_c ${hi} below temp_min_c ${lo}`;
        return checkTemp(hi, ref?.temp_max_c ?? null, "temp_max_c") ?? checkTemp(lo, ref?.temp_min_c ?? null, "temp_min_c");
      },
      fallback: { provider: "Open-Meteo forecast (daily)", url: forecastUrl(farm.lat, farm.lon), fetch: async () => asForecast(await getDetail(), farm.location) },
    }),
    buy("STORM_ALERT_GENERAL", { location: farm.location, window_hours: 72 }, {
      ...base,
      need: ["risk_score", "risk_level"],
      maxAgeHours: sinceMidnight,
      sanity: (v) => {
        const s = num(v.risk_score);
        if (s == null || s < 0 || s > 1) return `risk_score ${v.risk_score} outside 0-1`;
        if (!["LOW", "MODERATE", "HIGH", "SEVERE"].includes(String(v.risk_level).toUpperCase())) return `risk_level ${v.risk_level} not a known grade`;
        return undefined;
      },
      fallback: { provider: "Open-Meteo forecast (derived storm score, see fallback/current.ts)", url: forecastUrl(farm.lat, farm.lon), fetch: async () => stormFromDaily(await getDetail(), 3) },
    }),
    // AIR_QUALITY_INDEX_GENERAL publishes no input schema and refuses any params
    // (400 no_input_schema), so it is asked as a free-form query. The answer has no
    // published shape either, so it always comes back raw: rawAqi reads `aqi` (or
    // "AQI of about N" in the text) and the value must be in range (same reader and
    // check as the plan stage, so the two share the cache).
    buy("AIR_QUALITY_INDEX_GENERAL", { location: farm.location }, {
      ...base,
      query: `What is the current air quality index (US AQI), PM2.5 and ozone in ${farm.location}?`,
      need: ["aqi"],
      raw: rawAqi,
      maxAgeHours: sinceMidnight,
      sanity: (v) => {
        const a = num(v.aqi);
        return a == null || a < 0 || a > 500 ? `aqi ${String(v.aqi)} is outside 0-500` : undefined;
      },
      fallback: { provider: "Open-Meteo air quality (CAMS)", url: airUrl(farm.lat, farm.lon), fetch: () => fetchAir(farm.lat, farm.lon) },
    }),
    pestPlan?.due
      ? buy("NEWS_SEARCH_GENERAL", { query: pestPlan.query }, {
          ...base,
          need: ["answer"],
          maxAgeHours: PEST_NEWS_EVERY_HOURS,
          fallback: { provider: "GDELT DOC 2.0", url: gdeltUrl(pestPlan.gdeltQuery), fetch: () => fetchNews(pestPlan.gdeltQuery) },
        })
      : Promise.resolve(undefined),
  ]);
  evidence.push(tempB, fcB, stormB, airB);
  if (newsB) evidence.push(newsB);
  if (pestPlan && !pestPlan.due) notes.push(`Pest news last checked ${pestPlan.lastAt}; next check after ${PEST_NEWS_EVERY_HOURS} h.`);

  // 3) Today's weather, each value from a trusted source or null.
  const weather = {
    temp_c: tempB.trusted ? num(tempB.value.temperature_c) : null,
    temp_max_c: fcB.trusted ? num(fcB.value.temp_max_c) : null,
    temp_min_c: fcB.trusted ? num(fcB.value.temp_min_c) : null,
    precip_mm: detail?.precip_mm ?? null,
    precipitation_probability_pct: fcB.trusted ? num(fcB.value.precipitation_probability_pct) : null,
    humidity_pct: detail?.humidity_pct ?? null,
    wind_kmh: detail?.wind_kmh ?? null,
    gust_kmh: detail?.gust_kmh ?? null,
    condition: fcB.trusted ? (fcB.value.condition ?? null) : null,
    min_next_72h_c: detail ? minOf(detail.daily.tmin) : null,
    sources: {
      temp_c: sourceOf(tempB),
      temp_max_c: sourceOf(fcB),
      temp_min_c: sourceOf(fcB),
      precip_mm: sourceOf(detailB),
      humidity_pct: sourceOf(detailB),
      wind_kmh: sourceOf(detailB),
    },
  };
  for (const [k, b] of [["temperature", tempB], ["forecast", fcB]] as const) if (!b.trusted) notes.push(`No trusted ${k} today: ${b.note ?? b.mode}.`);
  const storm = stormB.trusted
    ? { ...pick(stormB.value, ["risk_score", "risk_level", "peak_gust_kmh", "precipitation_mm", "window", "components"]), source: sourceOf(stormB) }
    : { risk_score: null, risk_level: null, source: "unavailable", note: stormB.note };
  const air = airB.trusted
    ? { ...pick(airB.value, ["pm2_5", "pm10", "ozone", "category", "observed_at", "source_note"]), us_aqi: num(airB.value.aqi ?? airB.value.us_aqi), source: sourceOf(airB) }
    : { us_aqi: null, source: "unavailable", note: airB.note };

  // 4) Log today (upsert: a second run the same day replaces the row).
  const gddToday = crop ? dailyGdd(weather.temp_max_c, weather.temp_min_c, crop.gdd_base_c, upperCutoff(crop.id)) : null;
  upsertLog(farm.id, today, {
    temp_c: weather.temp_c,
    temp_max_c: weather.temp_max_c,
    temp_min_c: weather.temp_min_c,
    precip_mm: weather.precip_mm,
    humidity_pct: weather.humidity_pct,
    wind_kmh: weather.wind_kmh,
    storm_risk: num((storm as any).risk_score),
    storm_level: ((storm as any).risk_level as string | null) ?? null,
    aqi: num((air as any).us_aqi),
    gdd: gddToday,
    raw: JSON.stringify({ weather, storm, air, ask_ids: evidence.map((e) => e.ask_id) }),
  });

  // 5) Crop stage by degree days.
  let crop_stage: CropStage | undefined;
  if (farm.current_crop && !crop) notes.push(`Crop "${farm.current_crop}" is not in the rule database, so its stage cannot be tracked.`);
  if (crop && farm.sown_on) {
    // The CLI and API validate sowing dates, but a row can still hold a bad one
    // (older data, direct DB edits): never track a stage from an impossible date.
    if (!isRealDate(farm.sown_on)) notes.push(`Sowing date "${farm.sown_on}" is not a real calendar date, so the crop stage is not tracked. Record the sowing date again.`);
    else if (farm.sown_on > today) notes.push(`Sowing date ${farm.sown_on} is after today (${today}), so the crop stage is not tracked yet.`);
    else {
      const r = await trackStage(farm, crop, today, evidence);
      crop_stage = r.stage;
      notes.push(...r.notes);
    }
  }

  // 6) Alerts.
  const history = readHistory(farm.id, addDays(today, -HISTORY_DAYS), today);
  const diseasesForCrop = crop ? (opts.diseases ?? allDiseases).filter((d) => d.crop === crop.id) : [];
  const pestHit = newsB?.trusted && crop ? pestHits(newsB, crop) : null;
  const alerts = evaluateAlerts({
    weather: { temp_max_c: weather.temp_max_c, temp_min_c: weather.temp_min_c, precip_mm: weather.precip_mm, humidity_pct: weather.humidity_pct, min_next_72h_c: weather.min_next_72h_c },
    storm: { risk_level: (storm as any).risk_level ?? null, risk_score: num((storm as any).risk_score), peak_gust_kmh: num((storm as any).peak_gust_kmh), precipitation_mm: num((storm as any).precipitation_mm) },
    air: { us_aqi: num((air as any).us_aqi), ozone: num((air as any).ozone) },
    history,
    crop,
    irrigated: farm.irrigated,
    diseases: diseasesForCrop,
    pestNews: pestHit,
    gdd: crop_stage ? { accumulated: crop_stage.gdd_accumulated, to_maturity: crop_stage.gdd_to_maturity } : undefined,
  });
  storeAlerts(farm, today, alerts, { storm: stormB, frost: fcB, heat: fcB, rain: detailB, dry: detailB, air: airB, pest: newsB, disease: detailB });

  const report: DailyReport & { notes: string[] } = {
    farm_id: farm.id,
    date: today,
    weather,
    storm,
    air,
    crop_stage,
    alerts,
    evidence,
    cost_usd: totalCost(evidence),
    notes,
  };
  saveReport(farm.id, "daily", report);
  return report;
}

// ---------- crop stage ----------

/** How far ahead the harvest projection looks, in days. */
const PROJECTION_DAYS = 300;
/** Below this share of days since sowing with weather, the stage is flagged unreliable and no harvest date is given. */
const MIN_COVERAGE = 0.8;

async function trackStage(farm: Farm, crop: CropRule, today: string, evidence: Bought[]): Promise<{ stage: CropStage; notes: string[] }> {
  const notes: string[] = [];
  const sown = farm.sown_on!;
  const from = daysBetween(sown, today) > MAX_BACKFILL_DAYS ? addDays(today, -MAX_BACKFILL_DAYS) : sown;
  if (from !== sown) notes.push(`Sown over ${MAX_BACKFILL_DAYS} days ago; degree days counted from ${from} only.`);

  // Backfill the days since sowing that the log does not have yet.
  const logged = new Set((db().prepare("SELECT date FROM weather_log WHERE farm_id = ? AND date >= ? AND date < ? AND temp_max_c IS NOT NULL AND temp_min_c IS NOT NULL").all(farm.id, from, today) as { date: string }[]).map((r) => r.date));
  const missing: string[] = [];
  for (let d = from; d < today; d = addDays(d, 1)) if (!logged.has(d)) missing.push(d);
  if (missing.length) {
    const lo = missing[0];
    const hi = missing[missing.length - 1];
    let urls: string[] = [];
    const hb = await buy("WEATHER_HISTORY_DAILY", { location: `${round2(farm.lat)},${round2(farm.lon)}`, start_date: lo, end_date: hi }, {
      farmId: farm.id,
      stage: "monitor",
      quoteOnly: true,
      need: ["days"],
      fallback: {
        provider: "Open-Meteo archive + forecast past_days",
        url: "https://archive-api.open-meteo.com/v1/archive",
        fetch: async () => {
          const r = await fetchHistory(farm.lat, farm.lon, lo, hi, today);
          urls = r.urls;
          return { days: r.days, urls: r.urls };
        },
      },
    });
    evidence.push(hb);
    if (hb.trusted) {
      const days = (hb.value.days as { date: string; tmax: number | null; tmin: number | null; precip_mm: number | null; humidity_pct: number | null }[]) ?? [];
      const ins = db().prepare(
        `INSERT INTO weather_log (farm_id, date, temp_max_c, temp_min_c, precip_mm, humidity_pct, gdd, raw) VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(farm_id, date) DO UPDATE SET temp_max_c = excluded.temp_max_c, temp_min_c = excluded.temp_min_c,
           precip_mm = COALESCE(weather_log.precip_mm, excluded.precip_mm), humidity_pct = COALESCE(weather_log.humidity_pct, excluded.humidity_pct), gdd = excluded.gdd
         WHERE weather_log.temp_max_c IS NULL OR weather_log.temp_min_c IS NULL`,
      );
      let n = 0;
      for (const d of days) {
        if (!missing.includes(d.date)) continue;
        ins.run(farm.id, d.date, d.tmax, d.tmin, d.precip_mm, d.humidity_pct, dailyGdd(d.tmax, d.tmin, crop.gdd_base_c, upperCutoff(crop.id)), JSON.stringify({ source: "backfill", provider: hb.provider, ask_id: hb.ask_id, urls }));
        n++;
      }
      notes.push(`Backfilled ${n} of ${missing.length} missing days since sowing from ${hb.provider ?? "history"} (ledger ask #${hb.ask_id}).`);
    } else {
      notes.push(`Could not backfill ${missing.length} days since sowing (${hb.note ?? hb.mode}); degree days are undercounted.`);
    }
  }

  const rows = db().prepare("SELECT date, temp_max_c AS tmax, temp_min_c AS tmin FROM weather_log WHERE farm_id = ? AND date >= ? AND date <= ? ORDER BY date").all(farm.id, from, today) as { date: string; tmax: number | null; tmin: number | null }[];
  const acc = accumulateDev(rows, crop, farm.lat);
  const daysSince = daysBetween(sown, today);
  const st = boundedStage(crop, acc.dev, daysSince);
  if (st.bound) notes.push(`Stage held by the crop calendar: ${st.bound}.`);

  // Harvest: walk the climate normals for the months ahead with the same model;
  // the recent pace is only the fallback when the normals cannot be fetched.
  let est = estimateHarvest(acc.days, crop.gdd_to_maturity, today);
  if (acc.dev < crop.gdd_to_maturity) {
    const tomorrow = addDays(today, 1);
    const nb = await buy("SEASONAL_CLIMATE_NORMAL", { location: `${round2(farm.lat)},${round2(farm.lon)}`, start: tomorrow, days: PROJECTION_DAYS }, {
      farmId: farm.id,
      stage: "monitor",
      quoteOnly: true, // no such Telegraph intent yet: the ledger records that
      need: ["daily"],
      fallback: { provider: "Open-Meteo archive (5-year average)", url: seasonNormalsUrl(farm.lat, farm.lon, tomorrow, PROJECTION_DAYS).url, fetch: async () => (await seasonNormals(farm.lat, farm.lon, tomorrow, PROJECTION_DAYS)).value as unknown as Record<string, unknown> },
    });
    evidence.push(nb);
    const daily = nb.trusted && Array.isArray(nb.value.daily) ? (nb.value.daily as { t_mean_c: number }[]) : undefined;
    const proj = daily && projectMaturity(crop, farm.lat, acc.dev, sown, today, daily.map((d) => d.t_mean_c));
    if (proj) est = proj;
    else notes.push(`Harvest date uses the recent pace because ${daily ? `maturity is not reached within ${PROJECTION_DAYS} days on the climate normals` : `climate normals were unavailable (${nb.note ?? nb.mode})`}.`);
  } else if (daysSince < crop.cycle_days_min) {
    est = { ...est, date: addDays(sown, crop.cycle_days_min), basis: `mature by degree days, held to the crop's minimum cycle of ${crop.cycle_days_min} days`, note: `degree days to maturity reached, but not before the crop's minimum cycle of ${crop.cycle_days_min} days` };
  }

  // Coverage: a stage built on a fraction of the days is not reported as fact.
  const expected = daysBetween(from, today) + 1;
  const used = acc.days.length - acc.missing.length;
  const coverage = expected > 0 ? used / expected : 1;
  const unreliable = coverage < MIN_COVERAGE;
  if (used < expected) notes.push(`Degree days use ${used} of ${expected} days since sowing; missing days count as zero.`);
  if (unreliable) notes.push(`UNRELIABLE: weather for only ${Math.round(coverage * 100)} % of the days since sowing could be obtained, so the stage and harvest date below are not usable as given.`);
  notes.push(
    `Crop stage from growing degree days: base ${crop.gdd_base_c} C, Tmax capped at ${upperCutoff(crop.id)} C${acc.photoperiod ? `, slowed by day length before flowering (long-day crop; ${acc.total} degree days = ${acc.dev} development units)` : ""}, no stage earlier than its share of the crop's minimum cycle. Harvest estimate: ${est.note}.`,
  );

  const stage: CropStage & Record<string, unknown> = {
    crop: crop.id,
    days_since_sowing: daysSince,
    gdd_accumulated: acc.total,
    gdd_to_maturity: crop.gdd_to_maturity,
    stage: unreliable ? `${st.stage} (unreliable: ${Math.round(coverage * 100)} % of days have weather)` : st.stage,
    next_stage: st.next_stage,
    est_harvest: unreliable ? undefined : (est.date ?? undefined),
    est_harvest_basis: unreliable ? "none (too few days of weather)" : est.basis,
    gdd_to_next_stage: st.gdd_to_next ?? null,
    gdd_method: `averaging, base ${crop.gdd_base_c} C, Tmax cap ${upperCutoff(crop.id)} C${acc.photoperiod ? `, CERES day-length factor before flowering (P1D ${PHOTOPERIOD[crop.id]!.p1d})` : ""}; stages bounded by gdd_fraction x cycle_days_min (${crop.cycle_days_min} d)`,
    // extra fields: how the numbers were made
    development_units: acc.dev,
    fraction: st.fraction,
    stage_bound: st.bound,
    weather_coverage: round2(coverage),
    gdd_per_day: est.gdd_per_day,
  };
  return { stage, notes };
}

// ---------- pest news ----------

function pestNewsPlan(farm: Farm, crop: CropRule): { due: boolean; query: string; gdeltQuery: string; lastAt?: string } | undefined {
  const pests = (crop.key_pests ?? []).slice(0, 3);
  if (!pests.length) return undefined;
  const country = countryName(farm.country);
  const query = `Recent news of ${pests.join(" or ")} outbreaks on ${crop.name} in ${country}`.slice(0, 250);
  const gdeltQuery = `(${pests.map((p) => `"${p}"`).join(" OR ")}) ${country.split(" ")[0]}`;
  const last = db()
    .prepare(`SELECT at FROM asks WHERE farm_id = ? AND intent = 'NEWS_SEARCH_GENERAL' AND mode != 'unavailable' AND at >= strftime('%Y-%m-%dT%H:%M:%SZ','now', ?) ORDER BY id DESC LIMIT 1`)
    .get(farm.id, `-${PEST_NEWS_EVERY_HOURS} hours`) as { at: string } | undefined;
  return { due: !last, query, gdeltQuery, lastAt: last?.at };
}

/** Pests named, and not negated, in a trusted news answer. */
export function pestHits(b: Pick<Bought, "value">, crop: Pick<CropRule, "key_pests">): { pests: string[]; text: string; sources?: string[] } | null {
  const text = [b.value.answer, b.value.brief].filter((x) => typeof x === "string").join("\n");
  if (!text || Number(b.value.result_count ?? 1) === 0) return null;
  // Same negation handling as caption matching: "no reports of whitefly" is not a hit.
  const pests = (crop.key_pests ?? []).filter((p) => assertedMention(text, p));
  if (!pests.length) return null;
  return { pests, text: text.replace(/\s+/g, " ").trim(), sources: Array.isArray(b.value.sources) ? (b.value.sources as string[]).slice(0, 5) : undefined };
}

// ---------- alerts ----------

function storeAlerts(farm: Farm, today: string, alerts: Alert[], askFor: Record<string, Bought | undefined>) {
  // Today's alerts already stored for this farm (farm-local day, converted to UTC).
  const offH = Math.round(farm.lon / 15);
  const startUtc = new Date(Date.parse(today + "T00:00:00Z") - offH * 3_600_000).toISOString().slice(0, 19) + "Z";
  const endUtc = new Date(Date.parse(today + "T00:00:00Z") + (24 - offH) * 3_600_000).toISOString().slice(0, 19) + "Z";
  const existing = (listAlerts(farm.id, 500) as { at: string; kind: string; level: Alert["level"]; message: string }[]).filter((a) => a.at >= startUtc && a.at < endUtc);
  for (const a of dedupeAlerts(alerts, existing)) {
    addAlert({ farm_id: farm.id, level: a.level, kind: a.kind, message: a.message, action: a.action, ask_id: askFor[a.kind]?.ask_id });
  }
}

// ---------- weather log ----------

function upsertLog(farmId: number, date: string, v: Record<string, number | string | null>) {
  const cols = Object.keys(v);
  db()
    .prepare(
      `INSERT INTO weather_log (farm_id, date, ${cols.join(", ")}) VALUES (?, ?, ${cols.map(() => "?").join(", ")})
       ON CONFLICT(farm_id, date) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}`,
    )
    .run(farmId, date, ...cols.map((c) => v[c]));
}

function readHistory(farmId: number, from: string, to: string): DayRecord[] {
  return db()
    .prepare("SELECT date, temp_max_c AS tmax, temp_min_c AS tmin, precip_mm, humidity_pct FROM weather_log WHERE farm_id = ? AND date >= ? AND date <= ? ORDER BY date")
    .all(farmId, from, to) as unknown as DayRecord[];
}

// ---------- photo analysis ----------

export interface PhotoOptions {
  crop?: string;
  /** Override the provider chain (tests). */
  providers?: VisionProvider[];
  /** Override the disease rules (tests). */
  diseases?: DiseaseRule[];
}

export async function analyzePhoto(farmId: number, image: string, opts: PhotoOptions = {}): Promise<PhotoReport> {
  const farm = getFarm(farmId);
  if (!farm) throw new Error(`farm ${farmId} not found`);
  const crop = opts.crop ?? farm.current_crop;
  const all = opts.diseases ?? allDiseases;
  const forCrop = crop ? all.filter((d) => d.crop === crop) : [];
  const rules = forCrop.length ? forCrop : all;
  const notes: string[] = [];
  if (crop && !forCrop.length) notes.push(`No disease rules for ${crop} in the database; matching against all ${all.length} rules.`);

  let chain: ChainResult;
  try {
    const img = await loadImage(image);
    chain = await runChain(img, { farmId, crop, rules }, opts.providers);
  } catch (e) {
    chain = { provider: "manual", reading: undefined, notes: [`could not read the image: ${e instanceof Error ? e.message : String(e)}`], evidence: [] };
  }
  notes.push(...chain.notes);
  const r = chain.reading;
  if (r) notes.push(...r.notes);

  // Growth stage: the degree-day tracker, when this is the crop in the ground.
  let growth_stage: string | undefined;
  if (crop && crop === farm.current_crop && farm.sown_on) {
    const daily = latestReport<DailyReport>(farmId, "daily");
    if (daily?.crop_stage?.crop === crop) {
      growth_stage = daily.crop_stage.stage;
      notes.push(`Growth stage "${growth_stage}" comes from growing degree days (daily report of ${daily.date}), not from the photo.`);
    } else notes.push("Run the daily job to get the growth stage from degree days.");
  }
  if (r?.growth_stage) notes.push(`The vision provider's own growth-stage estimate: ${r.growth_stage}.`);

  const confident = r?.status === "confident";
  const diseased = confident && r!.healthy === false;
  const remedies = diseased && r!.rule ? (r!.withholdChemical ? { ...r!.rule.remedies, chemical: [] } : r!.rule.remedies) : undefined;
  if (!r || r.status !== "confident") {
    const self = crop ? rules.filter((d) => d.crop === crop).slice(0, 12) : [];
    notes.push(
      self.length
        ? `No confident diagnosis. Self-check against these known problems of ${crop}: ` + self.map((d) => `${d.name}: ${(d.symptoms ?? []).slice(0, 2).join("; ")}`).join(" | ")
        : crop
          ? `No confident diagnosis and no disease rules for ${crop} to self-check against. Show the plant to a local extension officer.`
          : "No confident diagnosis. Say which crop the photo shows (or record the crop in the ground) to get a self-check list of its known problems.",
    );
  }

  const evidence = chain.evidence;
  const report: PhotoReport = {
    farm_id: farmId,
    image: /^https?:\/\//i.test(image) ? image : image.split(/[\\/]/).pop() ?? image,
    at: new Date().toISOString(),
    crop: r?.crop ?? crop,
    growth_stage,
    healthy: confident ? r!.healthy : null,
    diagnoses: r?.diagnoses ?? [],
    remedies,
    provider: chain.provider,
    notes,
    evidence,
    cost_usd: totalCost(evidence),
  };
  saveReport(farmId, "photo", report);

  if (diseased) {
    const top = r!.diagnoses[0];
    const name = r!.rule?.name ?? top?.name ?? top?.label ?? "disease";
    const alert: Alert = {
      level: (r!.rule?.severity === "high" ? "warning" : "watch") as Alert["level"],
      kind: "disease",
      message: `${name} on photo: ${chain.provider} diagnosis at ${Math.round((top?.confidence ?? 0) * 100)} % confidence.`,
      action: remedies?.cultural?.[0] ? `Confirm in the field, then: ${remedies.cultural[0]}` : "Confirm in the field and ask a local extension officer for treatment.",
    };
    storeAlerts(farm, farmLocalDate(farm), [alert], { disease: evidence[evidence.length - 1] });
  }
  return report;
}

// ---------- helpers ----------

function findCrop(id: string | undefined, override?: CropRule[]): CropRule | undefined {
  if (!id) return undefined;
  return override ? override.find((c) => c.id === id) : cropById(id) ?? allCrops.find((c) => c.id === id);
}

/** The farm-local date runDaily logs under (time zone approximated from longitude). Use this, not a UTC date, to ask "has today run?". */
export function farmLocalDate(farm: Pick<Farm, "lon">, now: Date = new Date()): string {
  return localDate(farm.lon, now.getTime());
}

/** Farm-local calendar date, approximating the time zone from longitude (15 degrees per hour). */
export function localDate(lon: number, now = Date.now()): string {
  return new Date(now + Math.round(lon / 15) * 3_600_000).toISOString().slice(0, 10);
}

function hoursSinceLocalMidnight(lon: number): number {
  const local = Date.now() + Math.round(lon / 15) * 3_600_000;
  return Math.max(0.1, (local % 86_400_000) / 3_600_000);
}

export function checkTemp(v: number | null, ref: number | null, field: string): string | undefined {
  if (v == null) return `${field} missing`;
  if (v < TEMP_RANGE_C[0] || v > TEMP_RANGE_C[1]) return `${field} ${v} C outside ${TEMP_RANGE_C[0]}..${TEMP_RANGE_C[1]}`;
  if (ref != null && Math.abs(v - ref) > TEMP_AGREEMENT_C) return `${field} ${v} C is ${round2(Math.abs(v - ref))} C from Open-Meteo's ${ref} C (limit ${TEMP_AGREEMENT_C})`;
  return undefined;
}

function sourceOf(b: Bought): string {
  if (b.mode === "paid" || b.mode === "cache") return `telegraph:${b.intent}${b.miner_name ? ` (${b.miner_name})` : ""}`;
  if (b.mode === "fallback") return b.trusted ? (b.provider ?? "fallback") : `${b.provider ?? "fallback"} (incomplete)`;
  return "unavailable";
}

function countryName(iso2: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(iso2.toUpperCase()) ?? iso2;
  } catch {
    return iso2;
  }
}

function pick(v: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => v[k] !== undefined).map((k) => [k, v[k]]));
}

function num(x: unknown): number | null {
  const n = typeof x === "string" && x.trim() !== "" ? Number(x) : x;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

function minOf(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? Math.min(...v) : null;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

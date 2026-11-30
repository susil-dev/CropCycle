// Plan stage: gather a farm's growing conditions (each bought through buy(),
// with a free fallback where one exists), score every crop in the rule
// database with the deterministic engine in engine/cropScore.ts, and return
// ranked main crops, intermediary crops for the best one, rejections with
// reasons, alerts and a plain-language summary. A language model may reword
// the summary; it never changes the ranking.

import { buy, payingStatus, rawAqi, rawReply, totalCost, type Fallback } from "../gateway.js";
import { getFarm, saveReport } from "../db.js";
import { crops as allCrops, rotations as allRotations } from "../data/index.js";
import type { Bought, CropCandidate, CropRule, Farm, PlanReport, RotationRule, SoilTexture } from "../types.js";
import { airQuality, airUrl, landWater, forecastDaily, forecastToIntent, forecastUrl, seasonNormals, seasonNormalsUrl, stormFromForecast, summariseNormals, type ForecastDay, type NormalDay } from "../fallback/weather.js";
import { soilGrids, soilUrl } from "../fallback/soil.js";
import { FODDER_CATEGORIES, PERENNIAL_CATEGORIES, TIE_MARGIN, topTies, intermediaries, keywordHits, nextViableWindow, rankCrops, type ScoreInputs } from "../engine/cropScore.js";
import { daysBetween, monthYear, todayIso, validateSeasonStart } from "../engine/season.js";

export { validateSeasonStart };

export interface PlanOptions {
  /** ISO date sowing would start; default today. */
  season_start?: string;
  /** true = irrigated, false = rain-fed; omitted = not known (rain shortfall is a penalty, not a rejection). */
  irrigated?: boolean;
  /** Override the rule database (tests, or a temporary crop file). */
  crops?: CropRule[];
  rotations?: RotationRule[];
  /** The farm wants fodder: forage crops (berseem, alfalfa) may then be main crops. Default false: forage is offered only as an intermediary crop. */
  fodder?: boolean;
  /** Try to buy a farmer-friendly rewording of the summary. Default true. */
  explain?: boolean;
}

/** Days of season climatology fetched: long enough for a 180-day later sowing plus a long cycle. */
const SEASON_DAYS = 540;
const MAIN_LIMIT = 8;

export async function runPlan(farmId: number, opts: PlanOptions = {}): Promise<PlanReport> {
  const farm = getFarm(farmId);
  if (!farm) throw new Error(`No farm with id ${farmId}`);
  // The farm's own irrigation setting applies unless the caller overrides it.
  opts = { ...opts, irrigated: opts.irrigated ?? farm.irrigated };
  const today = todayIso();
  const problem = validateSeasonStart(opts.season_start, today);
  if (problem) throw new Error(problem);
  if (!(Math.abs(farm.lat) <= 90 && Math.abs(farm.lon) <= 180)) throw new Error(`Farm ${farmId} has impossible coordinates ${farm.lat},${farm.lon}`);
  const start = opts.season_start || today;
  const crops = opts.crops ?? allCrops;
  const rotations = opts.rotations ?? allRotations;
  const g = await gather(farm, start);

  // ---- conditions, each traceable to its ledger row
  const conditions: Record<string, unknown> = { season_start: start };
  const put = (key: string, value: unknown, b: Bought) => {
    if (value !== null && value !== undefined) conditions[key] = { value, ask_id: b.ask_id, source: sourceOf(b) };
  };
  const assumptions: string[] = [];
  const alerts: string[] = [];

  const wv = g.weather.trusted ? g.weather.value : undefined;
  const daily = Array.isArray(wv?.daily) ? (wv!.daily as ForecastDay[]) : undefined;
  if (wv) {
    put("forecast_10d_temp_max_c", num(wv.temp_max_c), g.weather);
    put("forecast_10d_temp_min_c", num(wv.temp_min_c), g.weather);
    put("forecast_10d_precip_probability_pct", num(wv.precipitation_probability_pct), g.weather);
    put("forecast_10d_precip_mm", num(wv.precipitation_mm), g.weather);
    put("forecast_10d_condition", wv.condition, g.weather);
  } else assumptions.push("10-day forecast unavailable: sowing windows are not adjusted for near-term weather");

  const sv = g.storm.trusted ? g.storm.value : undefined;
  if (sv) {
    put("storm_10d_risk_score", num(sv.risk_score), g.storm);
    put("storm_10d_risk_level", sv.risk_level, g.storm);
    put("storm_10d_peak_gust_kmh", num(sv.peak_gust_kmh), g.storm);
    if (g.storm.mode === "fallback") assumptions.push("Storm risk derived from the Open-Meteo forecast (gusts, daily rain, thunderstorm codes; formula in docs/decisions/plan.md), not a forecaster's warning");
  } else assumptions.push("Storm risk unavailable: sowing windows are not adjusted for storms");

  const av = g.air.trusted ? g.air.value : undefined;
  if (av) {
    put("air_us_aqi", num(av.aqi), g.air);
    put("air_pm2_5_ugm3", num(av.pm2_5_ugm3), g.air);
    put("air_ozone_ugm3", num(av.ozone_ugm3), g.air);
    assumptions.push("Air quality is one current reading, used as a proxy for the season (low weight)");
  } else assumptions.push("Air quality unavailable: air factor left out");

  // ---- land check (see docs/decisions/plan.md 11.3). Not farmland when either
  //   - the weather models' soil moisture is exactly 0 at the farm and at four
  //     points 5 km around it (their land-sea mask: oceans and large lakes), or
  //   - the terrain height is exactly 0 m or missing at all five points (open
  //     sea, sea ice) and no soil data came back.
  // Polders (-5 m), deltas and coasts have soil moisture above 0 nearby.
  const lw = g.land.mode === "fallback" || g.land.trusted ? g.land.value : undefined;
  const elevM = lw ? num(lw.elevation_m) : null;
  if (lw) put("elevation_m", elevM ?? "no data", g.land);
  if (lw && Array.isArray(lw.soil_moisture_m3m3)) put("land_check_soil_moisture_m3m3", lw.soil_moisture_m3m3, g.land);
  const soilNoData = g.soil.value.no_data === true;
  const soilOk = g.soil.trusted && typeof g.soil.value.ph === "number";
  const water = lw?.all_water === true;
  if (lw && (water || (lw.all_sea === true && !soilOk))) {
    const why = water
      ? `the weather models treat ${farm.lat},${farm.lon} and four points about 5 km around it as water (soil moisture exactly 0: sea or a large lake)`
      : `${farm.lat},${farm.lon} ${elevM === null ? "has no terrain height in the elevation model" : "is at exactly 0 m in the elevation model"}, as are four points about 5 km around it, and ${soilNoData ? "SoilGrids has no soil within about 2 km" : "the soil lookup did not answer either"} (open sea, sea ice or a polar cap)`;
    const report = refusal(farm, g, conditions, `Not farmland: ${why}. No crop plan is made; check the farm's coordinates.`);
    saveReport(farm.id, "plan", report);
    return report;
  }

  let soil: ScoreInputs["soil"];
  if (g.soil.trusted && typeof g.soil.value.ph === "number" && typeof g.soil.value.texture === "string") {
    soil = { ph: g.soil.value.ph as number, texture: g.soil.value.texture as SoilTexture };
    put("soil_ph", soil.ph, g.soil);
    put("soil_texture", soil.texture, g.soil);
    put("soil_clay_pct", num(g.soil.value.clay_pct), g.soil);
    put("soil_sand_pct", num(g.soil.value.sand_pct), g.soil);
    put("soil_silt_pct", num(g.soil.value.silt_pct), g.soil);
    put("soil_organic_carbon_g_kg", num(g.soil.value.soc_g_kg), g.soil);
    assumptions.push("Soil is a 250 m SoilGrids estimate for 0-30 cm, not a field soil test");
  } else assumptions.push(`Soil data unavailable (${soilNoData ? "SoilGrids has no data at the point or 2 km around it" : (g.soil.note ?? "no answer")}): soil pH and texture factors left out and weights renormalised`);

  let season: NormalDay[] | undefined;
  const nv = g.season.trusted ? g.season.value : undefined;
  if (nv && validProfile(nv.daily)) {
    season = nv.daily as NormalDay[];
    for (const n of [30, 90, 180]) {
      const s = summariseNormals(season, n);
      put(`season_next_${n}d_mean_temp_c`, s.mean_temp_c, g.season);
      put(`season_next_${n}d_rain_mm`, s.rain_mm, g.season);
      put(`season_next_${n}d_frost_days`, s.frost_days, g.season);
    }
    const years = Array.isArray(nv.years) ? (nv.years as number[]) : [];
    assumptions.push(`Season normals are a ${years.length || 5}-year average (${years.length ? `windows starting ${monthYear(start).split(" ")[0]} ${years[0]}-${years[years.length - 1]}` : "recent years"}) of daily archive weather, not a seasonal forecast`);
  } else assumptions.push(`Season climate unavailable (${g.season.note ?? "no data"}): without it no crop can be checked against temperature, rain or frost, so no crop is recommended`);
  // A 4xx or "no data" from the archive will not change on a retry; a network error or a 429 might.
  const seasonRateLimited = !season && /rate-limited|\b429\b/i.test(g.season.note ?? "");
  const seasonPermanent = !season && !seasonRateLimited && /\b4\d\d\b|no data|Invalid|no complete past window|out of (allowed )?range/i.test(g.season.note ?? "");

  // ---- trusted text answers (used only through keyword rules)
  const text: ScoreInputs["text"] = {};
  const textOf = (b: Bought, fields: string[]) => fields.map((f) => b.value[f]).flatMap((v) => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? [v] : [])).join(" ").trim();
  const useText = (key: "pest" | "satellite" | "outlook", b: Bought, fields: string[], label: string, cond: string) => {
    const t = b.trusted ? textOf(b, fields) : "";
    if (t) {
      text[key] = { text: t, ask_id: b.ask_id };
      put(cond, t.length > 600 ? t.slice(0, 597) + "..." : t, b);
    } else assumptions.push(`${label} unavailable or untrusted (${b.mode}${b.note ? `: ${b.note}` : ""}): left out`);
  };
  useText("satellite", g.satellite, ["summary", "findings"], "Satellite findings", "satellite_findings");
  useText("pest", g.pest, ["answer"], "Pest and disease news", "pest_news");
  useText("outlook", g.outlook, ["answer"], "Seasonal outlook", "seasonal_outlook");

  // ---- scoring inputs
  const inForecast = daysBetween(today, start) <= 9 && daysBetween(today, start) >= 0;
  const previous = farm.previous_crop ? crops.find((c) => c.id === farm.previous_crop) : undefined;
  if (farm.previous_crop && !rotations.length) assumptions.push("No rotation rules loaded: the previous crop only matters through the default same-crop penalty");
  if (farm.previous_crop && !previous) assumptions.push(`Previous crop "${farm.previous_crop}" is not in the rule database: rotation effects not applied`);
  if (!farm.previous_crop) assumptions.push("Previous crop not recorded: rotation effects not applied");
  if (opts.irrigated === true) assumptions.push("Irrigated: rainfall shortfall is assumed to be met by irrigation");
  else if (opts.irrigated === false) assumptions.push("Rain-fed (declared): crops needing more rain than the season brings are rejected");
  else assumptions.push("Irrigation not known: the main list is the rain-fed ranking (crops needing more rain than the season brings are rejected); the summary also names the best crops if you can irrigate");

  const inp: ScoreInputs = {
    start,
    season,
    soil,
    air: av ? { aqi: num(av.aqi), ozone_ugm3: num(av.ozone_ugm3) } : undefined,
    storm: sv && inForecast && typeof sv.risk_score === "number" ? { risk_score: sv.risk_score, risk_level: String(sv.risk_level), days: Array.isArray(sv.days) ? (sv.days as any[]) : undefined } : undefined,
    forecast: wv && inForecast ? { temp_min_c: num(wv.temp_min_c), daily: daily?.map((d) => ({ date: d.date, temp_min_c: d.temp_min_c })) } : undefined,
    // Unknown irrigation is planned as rain-fed (the safe reading); the irrigated alternative is reported in the summary.
    irrigated: opts.irrigated ?? false,
    area_ha: farm.area_ha,
    previous,
    rotations,
    text,
  };
  if (!inForecast) assumptions.push(`Season start ${start} is outside the 10-day forecast: sowing windows are not adjusted for near-term weather`);
  if (!crops.length) assumptions.push("Crop rule database is empty: nothing to rank");
  assumptions.push("Crop requirements are species-level ranges (FAO ECOCROP style); no cultivar data");

  // Cover crops are only offered as intermediary crops; forage crops too unless the farm asks for fodder.
  const mainPool = crops.filter((c) => c.category !== "cover" && (opts.fodder || !FODDER_CATEGORIES.includes(c.category)));
  if (!opts.fodder) assumptions.push("Forage crops (berseem, alfalfa) are offered only as intermediary crops; plan with fodder: true to rank them as main crops");
  // Climate is the one input the plan cannot do without: a ranking made without
  // it would recommend tropical crops in winter. Refuse rather than guess.
  const { ranked, rejected } = season ? rankCrops(mainPool, inp, "main") : { ranked: [], rejected: [] as { crop: string; why: string }[] };
  const main = ranked.slice(0, MAIN_LIMIT).map((r) => r.candidate);
  for (const r of ranked.slice(MAIN_LIMIT)) rejected.push({ crop: r.candidate.crop, why: `Viable (score ${r.candidate.score}) but ranked below the top ${MAIN_LIMIT}` });
  // Irrigation unknown: also rank as irrigated, so the summary can give both answers.
  let ifIrrigated: CropCandidate[] = [];
  if (season && opts.irrigated === undefined) {
    ifIrrigated = rankCrops(mainPool, { ...inp, irrigated: true }, "main").ranked.slice(0, 3).map((r) => r.candidate);
    if (ifIrrigated.length) conditions.if_irrigated_top3 = { value: ifIrrigated.map((c) => `${c.name} (${c.score})`), ask_id: g.season.ask_id, source: sourceOf(g.season) };
  }
  if (!season)
    alerts.push(
      seasonRateLimited
        ? "No recommendation: the free climate archive is rate-limiting requests right now; run the plan again in a minute or two."
        : seasonPermanent
        ? "No recommendation: the climate archive has no data for this place and date, so retrying will not help; check the coordinates and the season start."
        : "No recommendation: the season climate data could not be fetched. Run the plan again in a few minutes.",
    );

  let intermediary: CropCandidate[] = [];
  if (ranked.length) {
    const top = crops.find((c) => c.id === ranked[0].candidate.crop)!;
    intermediary = intermediaries(top, ranked[0].cycle_days, crops, inp);
  }

  // ---- alerts
  if (sv && inForecast && ["HIGH", "SEVERE"].includes(String(sv.risk_level))) {
    const worst = Array.isArray(sv.days) ? (sv.days as any[]).filter((d) => ["HIGH", "SEVERE"].includes(d.level)).map((d) => d.date) : [];
    alerts.push(`Storm risk ${sv.risk_level} in the next 10 days${worst.length ? ` (${worst.join(", ")})` : ""}${num(sv.peak_gust_kmh) != null ? `, gusts up to ${sv.peak_gust_kmh} km/h` : ""}: do not sow or spray on those days`);
  }
  const minT = wv ? num(wv.temp_min_c) : null;
  if (minT != null && minT <= 0 && inForecast) {
    const frostDays = daily?.filter((d) => d.temp_min_c != null && d.temp_min_c <= 0).map((d) => d.date) ?? [];
    alerts.push(`Frost forecast: minimum ${minT} C in the next 10 days${frostDays.length ? ` (${frostDays.length} frost day${frostDays.length > 1 ? "s" : ""} from ${frostDays[0]})` : ""}`);
  }
  if (av && num(av.aqi) != null && (av.aqi as number) > 150) alerts.push(`Very poor air quality now (US AQI ${av.aqi}${av.pm2_5_ugm3 != null ? `, PM2.5 ${av.pm2_5_ugm3} ug/m3` : ""}): ozone/particulate-sensitive crops may lose yield`);
  const pestAlerts = new Set<string>();
  for (const c of crops) for (const h of keywordHits(c, { pest: text.pest })) pestAlerts.add(`Pest report: news mentions ${h.term} ("${h.sentence}")`);
  alerts.push(...[...pestAlerts].slice(0, 3));

  let nextWindow: ReturnType<typeof nextViableWindow>;
  if (season && mainPool.length && main.length < 3) {
    nextWindow = nextViableWindow(mainPool, inp);
    const why = commonReason(rejected);
    alerts.push(
      `Sowing now is not advisable: ${rejected.filter(isHardReject).length} of ${mainPool.filter((c) => !PERENNIAL_CATEGORIES.includes(c.category)).length} seasonal crops fail a hard limit${why ? ` (mostly: ${why})` : ""}.` +
        (nextWindow ? ` Earliest sowing date in the season normals where at least 3 crops pass: around ${nextWindow.date} (${nextWindow.crops.join(", ")}).` : " No viable sowing date found in the next 180 days."),
    );
  }

  // ---- summary
  const template = season
    ? summaryTemplate(farm, start, main, intermediary, rejected, nextWindow, crops)
    : seasonRateLimited
      ? `No crop recommendation for ${farm.location}: the free climate archive (Open-Meteo) is rate-limiting requests right now (HTTP 429), so the season climate could not be fetched. Run the plan again in a minute or two.`
      : seasonPermanent
      ? `No crop recommendation for ${farm.location}: the climate archive has no data for this place and season start, and the plan does not rank crops without it. Retrying will not help; check the coordinates and the season start.`
      : `No crop recommendation for ${farm.location}: the season climate data (temperature, rain and frost over the coming months) could not be fetched, and the plan does not rank crops without it. Nothing else is wrong with the farm record; run the plan again in a few minutes.`;
  const evidence: Bought[] = [g.weather, g.storm, g.air, g.satellite, g.soil, g.season, g.pest, g.outlook, g.land];
  let summary = irrigationLead(main, ifIrrigated) + template;
  if (opts.explain !== false && main.length) {
    const ex = await explain(farm, start, main, intermediary, alerts);
    evidence.push(ex);
    const reply = ex.trusted && typeof ex.value.reply === "string" ? ex.value.reply.trim() : "";
    if (reply && mentions(reply, main[0])) {
      summary = reply;
      assumptions.push(`Summary reworded by a Telegraph miner (ask #${ex.ask_id}); ranking and scores are from the rule engine`);
    }
  }

  const ps = payingStatus();
  if (!evidence.some((b) => b.mode === "paid" || b.mode === "cache")) {
    assumptions.push(`Telegraph not paid (${ps.reason ?? "no trusted paid answer"}): every value in this report came from a free public fallback API; intents without a fallback were left out`);
  }

  const report: PlanReport = {
    farm_id: farm.id,
    generated_at: new Date().toISOString(),
    conditions,
    main,
    intermediary,
    rejected,
    alerts,
    summary,
    assumptions,
    evidence,
    cost_usd: totalCost(evidence),
  };
  saveReport(farm.id, "plan", report);
  return report;
}

// ---------- gathering ----------

interface Gathered {
  weather: Bought;
  storm: Bought;
  air: Bought;
  satellite: Bought;
  soil: Bought;
  season: Bought;
  pest: Bought;
  outlook: Bought;
  land: Bought;
}

async function gather(farm: Farm, start: string): Promise<Gathered> {
  const { lat, lon } = farm;
  const ll = `${round2(lat)},${round2(lon)}`;
  const base = { farmId: farm.id, stage: "plan" as const };
  // One Open-Meteo forecast call serves both the weather and the storm fallback.
  let fc: ReturnType<typeof forecastDaily> | undefined;
  const forecast = () => (fc ??= forecastDaily(lat, lon));
  const fb = (provider: string, url: string, fetch: () => Promise<Record<string, unknown>>): Fallback => ({ provider, url, fetch });
  const normalsUrl = seasonNormalsUrl(lat, lon, start, SEASON_DAYS).url;
  // The normals serve the season ask and scale the derived storm thresholds.
  let nm: ReturnType<typeof seasonNormals> | undefined;
  const normals = () => (nm ??= seasonNormals(lat, lon, start, SEASON_DAYS));
  const stormClimate = async () => {
    try {
      const d = (await normals()).value.daily.slice(0, 10);
      return { mean_daily_rain_mm: d.reduce((a, x) => a + x.precip_mm, 0) / Math.max(1, d.length) };
    } catch {
      return undefined; // fixed thresholds
    }
  };
  const month = monthYear(start);

  const [weather, storm, air, satellite, soil, season, pest, outlook, land] = await Promise.all([
    buy("WEATHER_FORECAST_GENERAL", { location: farm.location, window_hours: 240 }, {
      ...base,
      need: ["temp_max_c", "temp_min_c"],
      maxAgeHours: 6,
      sanity: (v) => (num(v.temp_max_c)! < num(v.temp_min_c)! || Math.abs(num(v.temp_max_c)!) > 60 ? "temperatures out of range" : undefined),
      fallback: fb("Open-Meteo forecast", forecastUrl(lat, lon), async () => forecastToIntent(farm.location, (await forecast()).days)),
    }),
    buy("STORM_ALERT_GENERAL", { location: farm.location, window_hours: 240 }, {
      ...base,
      need: ["risk_score", "risk_level"],
      maxAgeHours: 6,
      sanity: (v) => (typeof v.risk_score !== "number" || v.risk_score < 0 || v.risk_score > 1 ? "risk_score outside 0-1" : undefined),
      fallback: fb("Open-Meteo forecast (derived storm risk)", forecastUrl(lat, lon), async () => stormFromForecast(farm.location, (await forecast()).days, await stormClimate())),
    }),
    // AIR_QUALITY_INDEX_GENERAL publishes no input schema and the node refuses
    // any params (400 no_input_schema), so it is asked as a free-form query.
    // It has no response format either, so every answer comes back raw:
    // rawAqi reads `aqi` (or "AQI of about N" in the text), then the 0-500
    // check applies. See docs/decisions/plan.md.
    buy("AIR_QUALITY_INDEX_GENERAL", { location: farm.location }, {
      ...base,
      query: `What is the current air quality index (US AQI), PM2.5 and ozone in ${farm.location}?`,
      sanity: (v) => (Number(v.aqi) >= 0 && Number(v.aqi) <= 500 ? undefined : `aqi ${String(v.aqi)} is outside 0-500`),
      need: ["aqi"],
      raw: rawAqi,
      maxAgeHours: 3,
      fallback: fb("Open-Meteo air quality", airUrl(lat, lon), async () => (await airQuality(lat, lon)).value),
    }),
    buy("SATELLITE_IMAGERY_ANALYSIS_GENERAL", { location: ll, question: "What is the dominant land cover, vegetation vigour and visible soil or water-logging condition on farmland here?" }, {
      ...base,
      need: ["summary"],
      maxAgeHours: 72,
    }),
    // No Telegraph intent exists for soil properties: quoted (the quote fails,
    // which the ledger records) and answered by SoilGrids.
    buy("SOIL_PROPERTY_LOOKUP", { location: ll }, {
      ...base,
      need: ["ph", "texture"],
      quoteOnly: true,
      fallback: fb("ISRIC SoilGrids v2", soilUrl(round4(lat), round4(lon)), async () => {
        const s = await soilGrids(lat, lon);
        if (s.status === "ok") return { ...s.value, url_used: s.url, points_tried: s.tried.length };
        if (s.status === "no_data") return { no_data: true, points_tried: s.tried.length };
        throw new Error(s.error);
      }),
    }),
    buy("SEASONAL_CLIMATE_NORMAL", { location: ll, start, days: SEASON_DAYS }, {
      ...base,
      need: ["daily"],
      quoteOnly: true,
      fallback: fb("Open-Meteo archive (5-year average)", normalsUrl, async () => {
        const n = await normals();
        const s = summariseNormals(n.value.daily, 120);
        return { location: ll, start, days: SEASON_DAYS, years: n.value.years, temp_mean_c_120d: s.mean_temp_c, precip_mm_120d: s.rain_mm, frost_days_120d: s.frost_days, daily: n.value.daily };
      }),
    }),
    buy("NEWS_SEARCH_GENERAL", { query: `locust swarm OR armyworm OR crop pest outbreak OR crop disease outbreak ${regionOf(farm)} ${month}` }, {
      ...base,
      need: ["answer"],
      maxAgeHours: 12,
    }),
    buy("RESEARCH_QUERY_GENERAL", {
      question: `What is the current official seasonal climate outlook (ENSO state, monsoon or rainy-season forecast) for ${regionOf(farm)} for the six months from ${month}? Say whether rainfall and temperature are expected above, near or below normal.`,
    }, { ...base, need: ["answer"], maxAgeHours: 72 }),
    // No Telegraph intent for a land/water check: quoted, answered by Open-Meteo
    // (model soil moisture and terrain height at the farm and 4 points around it).
    buy("LAND_WATER_CHECK", { location: ll }, {
      ...base,
      quoteOnly: true,
      fallback: fb("Open-Meteo soil moisture + elevation (farm and 4 points 5 km around)", `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=soil_moisture_0_to_1cm`, async () => (await landWater(lat, lon)).value),
    }),
  ]);
  return { weather, storm, air, satellite, soil, season, pest, outlook, land };
}

async function explain(farm: Farm, start: string, main: CropCandidate[], inter: CropCandidate[], alerts: string[]): Promise<Bought> {
  const brief = {
    place: farm.location,
    sowing_from: start,
    ranking: main.slice(0, 3).map((c) => ({ crop: c.name, score: c.score, reasons: c.factors.filter((f) => f.weight > 0).sort((a, b) => b.score * b.weight - a.score * a.weight).slice(0, 2).map((f) => f.why), risks: c.risks.slice(0, 2) })),
    intermediary: inter.slice(0, 2).map((c) => c.name),
    alerts: alerts.slice(0, 2),
  };
  const message = `Explain this crop plan to a farmer in exactly 4 short, plain sentences. The ranking is already decided by a rule engine: keep the same order, name ${main[0].name} as the first choice, and do not add crops or numbers that are not given. Plan: ${JSON.stringify(brief)}`;
  // Some miners answer raw with `answer` instead of `reply` (rawReply); either
  // way the text must name the first crop, or the template summary is kept.
  return buy("CHAT_COMPLETION_GENERAL", { message }, { farmId: farm.id, stage: "explain", need: ["reply"], raw: rawReply, sanity: replyNames(main[0]) });
}

/** Sanity check for a reworded summary: it must name the crop ranked first. */
export function replyNames(first: Pick<CropCandidate, "crop" | "name">): (v: Record<string, unknown>) => string | undefined {
  return (v) => (typeof v.reply === "string" && mentions(v.reply, first) ? undefined : `reply does not name ${first.name}, the crop ranked first`);
}

// ---------- helpers ----------

function refusal(farm: Farm, g: Gathered, conditions: Record<string, unknown>, why: string): PlanReport {
  const evidence = [g.weather, g.storm, g.air, g.satellite, g.soil, g.season, g.pest, g.outlook, g.land];
  return {
    farm_id: farm.id,
    generated_at: new Date().toISOString(),
    conditions,
    main: [],
    intermediary: [],
    rejected: [],
    alerts: [why],
    summary: why,
    assumptions: ["Land check: model soil moisture exactly 0 at the farm and four points 5 km around it, or terrain height exactly 0 m / missing at all five with no soil data, is treated as not land"],
    evidence,
    cost_usd: totalCost(evidence),
  };
}

function summaryTemplate(farm: Farm, start: string, main: CropCandidate[], inter: CropCandidate[], rejected: { crop: string; why: string }[], next: ReturnType<typeof nextViableWindow>, crops: CropRule[]): string {
  const hardRejects = rejected.filter(isHardReject);
  if (!crops.length) return `No crop rules are loaded, so no plan could be made for ${farm.location}.`;
  if (!main.length) {
    const why = commonReason(hardRejects);
    return (
      `No crop in the database suits sowing at ${farm.location} from ${start}: all ${hardRejects.length} were rejected${why ? `, mostly because ${why.toLowerCase()}` : ""}.` +
      (next ? ` On the 5-year season normals, the earliest date where at least 3 crops become viable is around ${next.date} (${next.crops.slice(0, 3).join(", ")}).` : " No viable sowing date was found in the next 180 days.")
    );
  }
  const top = main[0];
  const best = top.factors.filter((f) => f.weight > 0).sort((a, b) => b.score * b.weight - a.score * a.weight)[0];
  const ties = topTies(main);
  const others = main.slice(ties.length > 1 ? ties.length : 1, ties.length > 1 ? ties.length + 2 : 3).map((c) => `${c.name} (${c.score})`);
  const lead =
    ties.length > 1
      ? `For ${farm.location}, sowing from ${start}, ${listNames(ties.map((c) => `${c.name} (${c.score})`))} score the same within the model's precision (less than ${TIE_MARGIN} point apart), so treat them as equally suitable; they are listed by their weakest factor${others.length ? `. Next: ${others.join(" and ")}` : ""}.`
      : `For ${farm.location}, sowing from ${start}, the best fit is ${top.name} (score ${top.score}/100)${others.length ? `, followed by ${others.join(" and ")}` : ""}.`;
  const parts = [
    lead,
    best ? `${best.why}.` : "",
    top.risks.length ? `Main risk: ${top.risks[0].replace(/\.$/, "")}.` : "",
    hardRejects.length ? `${hardRejects.length} crop${hardRejects.length > 1 ? "s were" : " was"} ruled out${commonReason(hardRejects) ? `, mostly because ${commonReason(hardRejects)!.toLowerCase()}` : ""}.` : "",
    inter.length ? `Suggested companion or follow-on crop: ${inter[0].name} (${inter[0].sow_window.split(":")[0].toLowerCase()}).` : "",
  ];
  return parts.filter(Boolean).join(" ");
}

/**
 * Lead sentence when irrigation is not known and it changes the answer: the
 * rain-fed top 3 (the main list) and the top 3 if the farm can irrigate.
 */
function irrigationLead(rainfed: CropCandidate[], irrigated: CropCandidate[]): string {
  if (!irrigated.length) return "";
  const a = rainfed.slice(0, 3).map((c) => c.crop).join();
  const b = irrigated.map((c) => c.crop).join();
  if (a === b) return "";
  const names = (xs: CropCandidate[]) => listNames(xs.map((c) => `${c.name} (${c.score})`));
  return `Irrigation is not recorded for this farm, and it changes the answer. If you cannot irrigate: ${rainfed.length ? names(rainfed.slice(0, 3)) : "no crop suits the season's rain"}. If you can irrigate: ${names(irrigated)}. The lists below are the rain-fed ones. `;
}

const listNames = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** A rejection on a hard limit (not "ranked below the top 8", not a perennial left out of a seasonal plan). */
const isHardReject = (r: { why: string }) => !/^(Viable|Perennial)/.test(r.why);

/** The most common kind of rejection, by the reason's leading words. */
function commonReason(rejected: { why: string }[]): string | undefined {
  const kinds: [RegExp, string][] = [
    [/^Too cold/, "it is too cold to establish now"],
    [/^Too hot/, "it is too hot to establish now"],
    [/^Season mean/, "the season temperature is outside their range"],
    [/^Frost-sensitive/, "frost is expected in their cycle"],
    [/above the crop's absolute maximum .* mm/, "the season is too wet"],
    [/^Rain-fed farm/, "the season is too dry for rain-fed growing"],
    [/^Would not mature/, "there is not enough heat to mature"],
    [/^Winter-kill/, "winter is too severe for them"],
    [/^Too late to establish before winter/, "it is too late to establish them before winter"],
    [/^Too much frost/, "frost is too frequent for them"],
  ];
  const counts = new Map<string, number>();
  for (const r of rejected) for (const [re, label] of kinds) if (re.test(r.why)) { counts.set(label, (counts.get(label) ?? 0) + 1); break; }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function mentions(text: string, c: Pick<CropCandidate, "crop" | "name">): boolean {
  const t = text.toLowerCase();
  const first = c.name.toLowerCase().split(/[\s(,]+/)[0];
  return t.includes(c.crop.toLowerCase().replace(/_/g, " ")) || (first.length >= 3 && t.includes(first));
}

function validProfile(v: unknown): boolean {
  return Array.isArray(v) && v.length >= 60 && v.every((d) => d && typeof d.t_mean_c === "number" && typeof d.t_min_c === "number" && typeof d.precip_mm === "number" && typeof d.frost_prob === "number");
}

function sourceOf(b: Bought): string {
  if (b.mode === "paid" || b.mode === "cache") return `telegraph:${b.intent}${b.miner_name ? ` (${b.miner_name})` : ""}`;
  return b.provider ? `fallback:${b.provider}` : b.mode;
}

/** The region part of the place name ("Ludhiana, Punjab, India" -> "Punjab, India") for news and outlook queries. */
function regionOf(farm: Farm): string {
  const parts = farm.location.split(",").map((s) => s.trim()).filter(Boolean);
  return parts.length >= 3 ? parts.slice(1).join(", ") : farm.location;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const round2 = (x: number) => Math.round(x * 100) / 100;
const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

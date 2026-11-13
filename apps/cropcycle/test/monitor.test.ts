// Tests for the Monitor stage: GDD, stage mapping, harvest estimate, every
// alert rule, label/keyword mapping, and runDaily / analyzePhoto end to end
// with an in-memory DB, a stubbed fetch and a fake Telegraph client.
// No network, no wallet, no rule-database JSON files needed.

import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { addFarm, db, listAlerts, listReports, useMemoryDb } from "../src/db.js";
import { setTelegraph } from "../src/gateway.js";
import { TelegraphError, type Telegraph } from "../src/telegraph.js";
import type { CropRule, DailyReport, DiseaseRule } from "../src/types.js";
import { accumulate, addDays, dailyGdd, estimateHarvest, stageFor } from "../src/engine/gdd.js";
import { THRESHOLDS, alertKey, dedupeAlerts, dryRun, evaluateAlerts, favouredDays, type AlertInput } from "../src/engine/alerts.js";
import { stormFromDaily, stormLevel } from "../src/fallback/current.js";
import { mapAir } from "../src/fallback/air.js";
import { pvCovers, ruleForLabel, scoreText, textSaysHealthy } from "../src/vision/match.js";
import { readPlantVillage, readTextLabels, runChain } from "../src/vision/index.js";
import { modelPresent } from "../src/vision/local.js";
import { analyzePhoto, checkTemp, localDate, pestHits, runDaily } from "../src/stages/monitor.js";
import type { VisionProvider } from "../src/vision/types.js";

const here = dirname(fileURLToPath(import.meta.url));
const photo = (n: string) => resolve(here, "fixtures/photos", n);

// ---------- inline rule fixtures ----------

const tomato: CropRule = {
  id: "tomato", name: "Tomato", scientific: "Solanum lycopersicum", category: "vegetable", family: "Solanaceae",
  temp_opt_min: 20, temp_opt_max: 27, temp_abs_min: 7, temp_abs_max: 35,
  rain_opt_min: 400, rain_opt_max: 600, rain_abs_min: 300, rain_abs_max: 1200,
  ph_opt_min: 6, ph_opt_max: 7, ph_abs_min: 5, ph_abs_max: 8, soil_textures: ["medium"],
  cycle_days_min: 90, cycle_days_max: 140, gdd_base_c: 10, gdd_to_maturity: 1000,
  stages: [
    { name: "establishment", gdd_fraction: 0, description: "" },
    { name: "vegetative", gdd_fraction: 0.2, description: "" },
    { name: "flowering", gdd_fraction: 0.45, description: "" },
    { name: "fruiting", gdd_fraction: 0.65, description: "" },
    { name: "maturity", gdd_fraction: 0.95, description: "" },
  ],
  nitrogen_fixer: false, frost_tolerant: false, drought_tolerance: "low", waterlogging_tolerance: "low", ozone_sensitivity: "high",
  intercrops: [], key_pests: ["tomato leafminer", "whitefly"], typical_yield_t_ha: 35, hs_code: "070200", shipping: "reefer", shelf_life_days: 14, sources: [],
};
const wheat: CropRule = { ...tomato, id: "wheat", name: "Wheat", category: "cereal", family: "Poaceae", frost_tolerant: true, gdd_base_c: 0, gdd_to_maturity: 2000, drought_tolerance: "medium", waterlogging_tolerance: "medium", ozone_sensitivity: "medium", temp_abs_max: 34, key_pests: ["yellow rust"] };

const lateBlight: DiseaseRule = {
  id: "tomato_late_blight", crop: "tomato", name: "Late blight", pathogen: "Phytophthora infestans", kind: "oomycete",
  symptoms: ["dark water-soaked lesions on leaves", "white mould on leaf undersides in humid weather"],
  favoured_by: { temp_min_c: 10, temp_max_c: 25, humid: true },
  remedies: { cultural: ["Remove and destroy infected plants; improve air flow by staking"], biological: ["Bacillus subtilis sprays"], chemical: ["mancozeb protectant"] },
  severity: "high", classifier_labels: ["Tomato___Late_blight"], sources: [],
};
const earlyBlight: DiseaseRule = { ...lateBlight, id: "tomato_early_blight", name: "Early blight", pathogen: "Alternaria solani", kind: "fungal", symptoms: ["concentric rings target spots on older leaves"], favoured_by: { temp_min_c: 24, temp_max_c: 29, wet_leaves: true }, severity: "medium", classifier_labels: ["Tomato___Early_blight"] };
const mites: DiseaseRule = { ...lateBlight, id: "tomato_spider_mites", name: "Spider mites", pathogen: "Tetranychus urticae", kind: "pest", symptoms: ["fine webbing and yellow stippling"], favoured_by: { dry: true, temp_min_c: 25 }, severity: "medium", classifier_labels: ["Tomato___Spider_mites Two-spotted_spider_mite"] };
const DISEASES = [lateBlight, earlyBlight, mites];

// ---------- GDD ----------

describe("gdd", () => {
  test("daily GDD: averaging with Tmax cap and floor at zero", () => {
    assert.equal(dailyGdd(30, 20, 10), 15);
    assert.equal(dailyGdd(40, 20, 10, 30), 15); // 40 capped to 30
    assert.equal(dailyGdd(8, 2, 10), 0);
    assert.equal(dailyGdd(null, 2, 10), null);
    assert.equal(dailyGdd(35, 32, 10, 30), 20); // Tmin above the cap is held at the cap
  });

  test("accumulate sorts, sums and lists missing days", () => {
    const a = accumulate([{ date: "2026-01-03", tmax: 20, tmin: 10 }, { date: "2026-01-01", tmax: 30, tmin: 10 }, { date: "2026-01-02", tmax: null, tmin: 5 }], 10);
    assert.equal(a.total, 15);
    assert.deepEqual(a.missing, ["2026-01-02"]);
    assert.deepEqual(a.days.map((d) => d.date), ["2026-01-01", "2026-01-02", "2026-01-03"]);
  });

  test("stage mapping uses the start fraction of each stage", () => {
    assert.equal(stageFor(tomato, 0).stage, "establishment");
    assert.equal(stageFor(tomato, 199).stage, "establishment");
    const s = stageFor(tomato, 200);
    assert.equal(s.stage, "vegetative");
    assert.equal(s.next_stage, "flowering");
    assert.equal(s.gdd_to_next, 250);
    assert.equal(stageFor(tomato, 1200).stage, "maturity");
    assert.equal(stageFor(tomato, 1200).next_stage, undefined);
  });

  test("harvest estimate: recent 14-day pace, season fallback, mature", () => {
    const days = Array.from({ length: 20 }, (_, i) => ({ date: addDays("2026-01-01", i), gdd: i < 6 ? 5 : 10 }));
    // total = 6*5 + 14*10 = 170; remaining 830 at the last 14 days' 10/day = 83 days
    const e = estimateHarvest(days, 1000, "2026-01-20");
    assert.equal(e.basis, "recent_14d");
    assert.equal(e.days_remaining, 83);
    assert.equal(e.date, addDays("2026-01-20", 83));
    const few = estimateHarvest(days.slice(0, 5), 1000, "2026-01-05");
    assert.equal(few.basis, "season_avg");
    assert.equal(estimateHarvest(days, 100, "2026-01-20").basis, "mature");
    assert.equal(estimateHarvest([{ date: "2026-01-01", gdd: 0 }], 100, "2026-01-01").date, null);
  });
});

// ---------- alerts ----------

const calm: AlertInput = { weather: { temp_max_c: 25, temp_min_c: 15, precip_mm: 0, humidity_pct: 60 }, storm: { risk_level: "LOW", risk_score: 0.1 }, air: { us_aqi: 40, ozone: 50 }, history: [] };
const kinds = (i: AlertInput) => evaluateAlerts(i).map((a) => `${a.kind}:${a.level}`);

describe("alerts", () => {
  test("calm day raises nothing", () => assert.deepEqual(kinds(calm), []));

  test("storm by risk level", () => {
    assert.deepEqual(kinds({ ...calm, storm: { risk_level: "MODERATE" } }), ["storm:watch"]);
    assert.deepEqual(kinds({ ...calm, storm: { risk_level: "high" } }), ["storm:warning"]);
    assert.deepEqual(kinds({ ...calm, storm: { risk_level: "SEVERE", peak_gust_kmh: 110 } }), ["storm:severe"]);
  });

  test("frost watch/warning, frost-tolerant crops later", () => {
    assert.deepEqual(kinds({ ...calm, weather: { ...calm.weather, temp_min_c: 1.5 } }), ["frost:watch"]);
    assert.deepEqual(kinds({ ...calm, weather: { ...calm.weather, temp_min_c: 3, min_next_72h_c: -1 } }), ["frost:warning"]);
    assert.deepEqual(kinds({ ...calm, crop: wheat, weather: { ...calm.weather, temp_min_c: -1 } }), []);
    assert.deepEqual(kinds({ ...calm, crop: wheat, weather: { ...calm.weather, temp_min_c: -3 } }), ["frost:watch"]);
  });

  test("heat: crop absolute max, generic 35/40", () => {
    assert.deepEqual(kinds({ ...calm, weather: { ...calm.weather, temp_max_c: 36 } }), ["heat:watch"]);
    assert.deepEqual(kinds({ ...calm, weather: { ...calm.weather, temp_max_c: 41 } }), ["heat:warning"]);
    // the crop limit is on the day MEAN: 35.5/15 (mean 25) is only the generic watch; 39/32 (mean 35.5) is above 35
    assert.deepEqual(kinds({ ...calm, crop: { ...tomato, ozone_sensitivity: "low" }, weather: { ...calm.weather, temp_max_c: 35.5 } }), ["heat:watch"]);
    assert.deepEqual(kinds({ ...calm, crop: { ...tomato, ozone_sensitivity: "low" }, weather: { ...calm.weather, temp_max_c: 39, temp_min_c: 32 } }), ["heat:warning"]);
  });

  test("heavy rain by waterlogging tolerance, and 72 h total", () => {
    const lowTol = { ...tomato, ozone_sensitivity: "low" as const };
    assert.deepEqual(kinds({ ...calm, crop: lowTol, weather: { ...calm.weather, precip_mm: 35 } }), ["rain:watch"]);
    assert.deepEqual(kinds({ ...calm, weather: { ...calm.weather, precip_mm: 35 } }), []); // medium tolerance default
    assert.deepEqual(kinds({ ...calm, storm: { risk_level: "LOW", precipitation_mm: 210 } }), ["rain:warning"]);
  });

  test("dry spell counts consecutive logged dry days; a gap ends it", () => {
    const hist = Array.from({ length: 12 }, (_, i) => ({ date: addDays("2026-03-01", i), precip_mm: 0, humidity_pct: 60, tmax: 25, tmin: 15 }));
    assert.equal(dryRun(hist), 12);
    assert.equal(dryRun(hist.filter((d) => d.date !== "2026-03-10")), 2);
    const lowTol = { ...tomato, ozone_sensitivity: "low" as const };
    assert.deepEqual(kinds({ ...calm, crop: lowTol, history: hist }), ["dry:watch"]);
    assert.deepEqual(kinds({ ...calm, crop: { ...lowTol, drought_tolerance: "high" }, history: hist }), []);
    assert.deepEqual(kinds({ ...calm, crop: lowTol, history: hist, irrigated: true }), []);
    assert.match(evaluateAlerts({ ...calm, crop: lowTol, history: hist, irrigated: false })[0].message, /rain-fed/);
  });

  test("air: AQI > 150 warning, ozone-sensitive crops earlier", () => {
    assert.deepEqual(kinds({ ...calm, air: { us_aqi: 160 } }), ["air:warning"]);
    assert.deepEqual(kinds({ ...calm, air: { us_aqi: 120 } }), []);
    assert.deepEqual(kinds({ ...calm, crop: tomato, air: { us_aqi: 120, ozone: 110 } }), ["air:watch", "air:watch"]);
  });

  test("disease-favouring weather: 2 of the last 3 days, names the disease and first remedy", () => {
    const humid = (date: string, rh: number) => ({ date, tmax: 22, tmin: 14, precip_mm: 0, humidity_pct: rh });
    const hist = [humid("2026-03-01", 95), humid("2026-03-02", 60), humid("2026-03-03", 88), humid("2026-03-04", 85)];
    assert.equal(favouredDays(lateBlight, hist), 2);
    const a = evaluateAlerts({ ...calm, crop: { ...tomato, ozone_sensitivity: "low" }, diseases: DISEASES, history: hist });
    assert.equal(a.length, 1);
    assert.equal(a[0].kind, "disease");
    assert.equal(a[0].level, "watch");
    assert.match(a[0].message, /^Late blight weather:/);
    assert.match(a[0].action, /Remove and destroy infected plants/);
    // missing humidity never counts as humid
    assert.equal(favouredDays(lateBlight, hist.map((d) => ({ ...d, humidity_pct: null }))), 0);
    // a rule with no conditions never fires
    assert.equal(favouredDays({ favoured_by: {} }, hist), 0);
    // dry rule
    const dry = [1, 2, 3].map((i) => ({ date: `2026-03-0${i}`, tmax: 34, tmin: 20, precip_mm: 0, humidity_pct: 30 }));
    assert.equal(favouredDays(mites, dry), 3);
  });

  test("pest news and harvest approaching", () => {
    assert.deepEqual(kinds({ ...calm, pestNews: { pests: ["whitefly"], text: "Whitefly outbreak hits growers" } }), ["pest:watch"]);
    assert.deepEqual(kinds({ ...calm, gdd: { accumulated: 905, to_maturity: 1000 } }), ["harvest:info"]);
    assert.deepEqual(kinds({ ...calm, gdd: { accumulated: 850, to_maturity: 1000 } }), []);
  });

  test("most severe first", () => {
    const a = evaluateAlerts({ ...calm, storm: { risk_level: "SEVERE" }, gdd: { accumulated: 950, to_maturity: 1000 }, weather: { ...calm.weather, temp_max_c: 36 } });
    assert.deepEqual(a.map((x) => x.level), ["severe", "watch", "info"]);
  });

  test("de-duplication by kind, level and subject", () => {
    const a1 = { kind: "storm", level: "warning" as const, message: "Storm risk HIGH: next 72 h, risk 0.6." };
    const a2 = { kind: "storm", level: "warning" as const, message: "Storm risk HIGH: next 72 h, risk 0.62." };
    const a3 = { kind: "storm", level: "severe" as const, message: "Storm risk SEVERE: next 72 h." };
    assert.equal(alertKey(a1), alertKey(a2));
    assert.deepEqual(dedupeAlerts([a2, a3, a3], [a1]), [a3]);
  });

  test("thresholds table is exported and documented values hold", () => {
    assert.equal(THRESHOLDS.frost_watch_c, 2);
    assert.equal(THRESHOLDS.aqi_warning, 150);
  });
});

// ---------- fallbacks and sanity ----------

describe("fallback formulas", () => {
  const daily = (gust: number[], precip: number[], code: number[]) => ({ daily: { date: ["d1", "d2", "d3"], tmax: [], tmin: [], precip, gust, code } });
  test("storm score: max of gust, rain and thunder components", () => {
    assert.equal(stormFromDaily(daily([20, 30, 35], [0, 1, 0], [1, 2, 3])).risk_level, "LOW");
    const g = stormFromDaily(daily([20, 70, 35], [0, 0, 0], [1, 2, 3]));
    assert.equal(g.risk_score, 0.5);
    assert.equal(g.risk_level, "HIGH");
    assert.equal(stormFromDaily(daily([20, 20, 20], [10, 10, 10], [95, 1, 1])).risk_score, 0.5);
    assert.equal(stormFromDaily(daily([20, 20, 20], [10, 10, 10], [99, 1, 1])).risk_level, "SEVERE");
    assert.equal(stormFromDaily(daily([20, 20, 20], [40, 40, 0], [1, 1, 1])).risk_score, 0.75);
    assert.equal(stormLevel(0.249), "LOW");
  });
  test("air mapping", () => {
    const a = mapAir({ current: { us_aqi: 165, pm2_5: 83.8, ozone: 51, time: "t" } });
    assert.equal(a.us_aqi, 165);
    assert.equal(a.category, "Unhealthy");
  });
  test("temperature sanity: range and agreement with Open-Meteo", () => {
    assert.equal(checkTemp(20, 22, "t"), undefined);
    assert.match(checkTemp(70, null, "t")!, /outside/);
    assert.match(checkTemp(50, 20, "t")!, /from Open-Meteo/);
    assert.match(checkTemp(null, 20, "t")!, /missing/);
  });
  test("pest news hits ignore 'no news' answers", () => {
    assert.deepEqual(pestHits({ value: { answer: "Whitefly outbreak reported in Punjab", result_count: 3 } }, tomato)?.pests, ["whitefly"]);
    assert.equal(pestHits({ value: { answer: "No recent news of whitefly outbreaks.", result_count: 0 } }, tomato), null);
    assert.equal(pestHits({ value: { answer: "Locusts swarm", result_count: 2 } }, tomato), null);
  });
  test("local date from longitude", () => {
    assert.equal(localDate(75.85, Date.parse("2026-11-12T20:00:00Z")), "2026-11-13");
    assert.equal(localDate(-120, Date.parse("2026-11-12T05:00:00Z")), "2026-11-11");
  });
});

// ---------- vision mapping ----------

describe("vision mapping", () => {
  test("classifier label -> rule, preferring the crop", () => {
    assert.equal(ruleForLabel("tomato___late_blight", DISEASES)?.id, "tomato_late_blight");
    assert.equal(ruleForLabel("Potato___Late_blight", DISEASES), undefined);
    assert.ok(pvCovers("maize") && pvCovers("tomato") && !pvCovers("wheat"));
  });

  test("keyword scorer is transparent and ranks the named disease first", () => {
    const h = scoreText("A tomato leaf with dark water-soaked lesions, likely late blight (Phytophthora).", DISEASES);
    assert.equal(h[0].rule.id, "tomato_late_blight");
    assert.equal(h[0].score, 1); // name 0.5 + genus 0.3 + symptom 0.1 + crop 0.1
    assert.ok(h[0].hits.some((x) => x.startsWith("name")));
    assert.deepEqual(scoreText("a photo of a red car", DISEASES), []);
    assert.ok(textSaysHealthy("A healthy green tomato leaf"));
    assert.ok(!textSaysHealthy("A healthy-looking leaf with blight lesions"));
  });

  const pv = (pairs: [string, number][]) => pairs.map(([label, confidence]) => ({ label, confidence }));

  test("PlantVillage reading: confident, uncertain, not covered, crop restriction", () => {
    const c = readPlantVillage(pv([["Tomato___Late_blight", 0.9], ["Tomato___Early_blight", 0.05], ["Potato___Late_blight", 0.05]]), DISEASES);
    assert.equal(c.status, "confident");
    assert.equal(c.healthy, false);
    assert.equal(c.rule?.id, "tomato_late_blight");
    assert.equal(c.crop, "tomato");

    const u = readPlantVillage(pv([["Tomato___Late_blight", 0.4], ["Tomato___Early_blight", 0.35], ["Tomato___healthy", 0.25]]), DISEASES);
    assert.equal(u.status, "uncertain");
    assert.equal(u.diagnoses.length, 3);
    assert.equal(u.healthy, null);

    const n = readPlantVillage(pv([["Corn_(maize)___Common_rust_", 0.9]]), DISEASES, "wheat");
    assert.equal(n.status, "not_covered");
    assert.deepEqual(n.diagnoses, []);

    // restricted to tomato: 0.3 / (0.3 + 0.1) = 0.75
    const r = readPlantVillage(pv([["Potato___Late_blight", 0.6], ["Tomato___Late_blight", 0.3], ["Tomato___healthy", 0.1]]), DISEASES, "tomato");
    assert.equal(r.status, "confident");
    assert.equal(r.diagnoses[0].label, "Tomato___Late_blight");
    assert.equal(r.diagnoses[0].confidence, 0.75);

    // too little weight on the farm's crop
    const m = readPlantVillage(pv([["Grape___Black_rot", 0.95], ["Tomato___Late_blight", 0.05]]), DISEASES, "tomato");
    assert.equal(m.status, "uncertain");

    const h = readPlantVillage(pv([["Tomato___healthy", 0.8]]), DISEASES);
    assert.equal(h.healthy, true);
  });

  test("text labels: rule ids, classifier labels and plain names map to rules", () => {
    const t = readTextLabels({ labels: [{ label: "Late blight on tomato", confidence: 0.8 }] }, DISEASES, "tomato");
    assert.equal(t.status, "confident");
    assert.equal(t.rule?.id, "tomato_late_blight");
    const h = readTextLabels({ labels: [], healthy: true }, DISEASES);
    assert.equal(h.healthy, true);
  });
});

// ---------- end to end with stubs ----------

const realFetch = globalThis.fetch;
let fetchLog: string[] = [];

function dayList(from: string, to: string) {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

function stubFetch(today: string) {
  return async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    fetchLog.push(url.host + url.pathname);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    const daily = (dates: string[]) => ({
      time: dates,
      temperature_2m_max: dates.map(() => 22),
      temperature_2m_min: dates.map(() => 14),
      temperature_2m_mean: dates.map(() => 18),
      precipitation_sum: dates.map(() => 0),
      relative_humidity_2m_mean: dates.map(() => 92),
      wind_speed_10m_max: dates.map(() => 10),
      wind_gusts_10m_max: dates.map((_, i) => (i === 1 ? 75 : 20)),
      weather_code: dates.map(() => 3),
      precipitation_probability_max: dates.map(() => 10),
    });
    if (url.host === "api.open-meteo.com") {
      const past = Number(url.searchParams.get("past_days") || 0);
      if (past) return json({ daily: daily(dayList(addDays(today, -past), today)) });
      return json({ current: { temperature_2m: 18, relative_humidity_2m: 90 }, daily: daily(dayList(today, addDays(today, 2))) });
    }
    if (url.host === "archive-api.open-meteo.com") return json({ daily: daily(dayList(url.searchParams.get("start_date")!, url.searchParams.get("end_date")!)) });
    if (url.host === "air-quality-api.open-meteo.com") return json({ current: { us_aqi: 160, pm2_5: 70, pm10: 90, ozone: 40, time: "now" } });
    if (url.host === "api.gdeltproject.org") return json({ articles: [{ title: "Whitefly outbreak damages tomato crop in India", domain: "example.org", seendate: "20261110", url: "https://example.org/a" }] });
    return new Response("not stubbed", { status: 404 });
  };
}

/** A Telegraph client that quotes for free and, when `answers` is given, can "pay". */
function fakeTelegraph(answers?: Record<string, Record<string, unknown>>): Telegraph {
  return {
    canPay: !!answers,
    spentUsd: 0,
    maxSpendUsd: 1,
    account: undefined,
    async quote() {
      return { amountUusdc: 10000, priceUsd: 0.01, schemes: ["exact"] };
    },
    async ask(req: { intent?: string }) {
      const result = answers?.[req.intent!];
      if (!result) throw new TelegraphError("no_input_schema", 400, {});
      return {
        intent: req.intent!, miner_id: "m1", miner_name: "fake miner", result, result_shape: "intent",
        field_status: Object.fromEntries(Object.keys(result).map((k) => [k, "ok"])), cost_usd: 0.01, rail: "escrow",
        receipt: { receipt_hash: "0xabc", rail: "escrow", payer: "0x1", miner: "m1", intent: req.intent!, amount_uusdc: "10000", epoch_id: 1 },
      };
    },
  } as unknown as Telegraph;
}

describe("runDaily end to end", () => {
  let today: string;
  before(() => {
    today = localDate(75.85);
    globalThis.fetch = stubFetch(today) as typeof fetch;
  });
  after(() => {
    globalThis.fetch = realFetch;
    setTelegraph(undefined);
  });
  beforeEach(() => {
    useMemoryDb();
    fetchLog = [];
  });

  const farmAt = (sownDaysAgo: number) =>
    addFarm({ name: "Test", location: "Ludhiana, Punjab, India", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 1, current_crop: "tomato", sown_on: addDays(today, -sownDaysAgo) });

  test("unfunded: every value from fallbacks, stage tracked, alerts stored once, idempotent", async () => {
    setTelegraph(fakeTelegraph());
    const farm = farmAt(10);
    const r1 = await runDaily(farm.id, { crops: [tomato], diseases: DISEASES });

    assert.equal(r1.date, today);
    assert.equal(r1.weather.temp_max_c, 22);
    assert.equal(r1.weather.humidity_pct, 92);
    assert.equal(r1.storm.risk_level, "HIGH"); // 75 km/h gust -> (75-40)/60 = 0.58
    assert.equal(r1.air.us_aqi, 160);
    assert.ok(r1.evidence.every((e) => e.mode === "fallback"));
    assert.equal(r1.cost_usd, 0);
    assert.ok(r1.evidence.some((e) => e.intent === "WEATHER_HISTORY_DAILY"));
    assert.ok(r1.evidence.some((e) => e.intent === "NEWS_SEARCH_GENERAL"));

    // 11 days (sowing day .. today) at (22+14)/2 - 10 = 8 GDD each
    assert.equal(r1.crop_stage?.gdd_accumulated, 88);
    assert.equal(r1.crop_stage?.stage, "establishment");
    assert.equal(r1.crop_stage?.days_since_sowing, 10);
    assert.ok(r1.crop_stage?.est_harvest);

    const k = r1.alerts.map((a) => `${a.kind}:${a.level}`).sort();
    assert.deepEqual(k, ["air:warning", "disease:watch", "dry:watch", "pest:watch", "storm:warning"].sort());
    assert.match(r1.alerts.find((a) => a.kind === "disease")!.message, /Late blight/);

    const logRows = () => (db().prepare("SELECT COUNT(*) AS n FROM weather_log WHERE farm_id = ?").get(farm.id) as { n: number }).n;
    assert.equal(logRows(), 11);
    const nAlerts = listAlerts(farm.id).length;
    assert.equal(nAlerts, 5);

    // second run the same day: same rows, no new alerts, no second backfill or news search
    fetchLog = [];
    const r2 = await runDaily(farm.id, { crops: [tomato], diseases: DISEASES });
    assert.equal(logRows(), 11);
    assert.equal(listAlerts(farm.id).length, nAlerts);
    assert.equal(r2.crop_stage?.gdd_accumulated, 88);
    assert.ok(!r2.evidence.some((e) => e.intent === "WEATHER_HISTORY_DAILY"));
    assert.ok(!r2.evidence.some((e) => e.intent === "NEWS_SEARCH_GENERAL"));
    // The archive is still called once per run for the harvest projection
    // (climate normals); what must not repeat is the backfill, checked above.
    assert.equal(r2.crop_stage?.est_harvest_basis, "climate_normals");
    assert.equal(listReports<DailyReport>(farm.id, "daily").length, 2);
  });

  test("funded: bad Telegraph answer rejected by sanity check, good one used and then cached", async () => {
    setTelegraph(
      fakeTelegraph({
        WEATHER_CHECK_TEMPERATURE: { temperature_c: 41 }, // wrong place or stale: 23 C off Open-Meteo, rejected
        STORM_ALERT_GENERAL: { risk_score: 0.1, risk_level: "LOW", peak_gust_kmh: 20 },
        WEATHER_FORECAST_GENERAL: { temp_max_c: 23, temp_min_c: 13, location: "Ludhiana", when: "today" },
      }),
    );
    const farm = farmAt(3);
    const r = await runDaily(farm.id, { crops: [tomato], diseases: DISEASES });
    const by = (i: string) => r.evidence.find((e) => e.intent === i)!;
    assert.equal(by("WEATHER_CHECK_TEMPERATURE").mode, "fallback");
    assert.match(by("WEATHER_CHECK_TEMPERATURE").note!, /from Open-Meteo/);
    assert.equal(r.weather.temp_c, 18);
    assert.equal(by("STORM_ALERT_GENERAL").mode, "paid");
    assert.equal(r.storm.risk_level, "LOW");
    assert.equal(r.weather.temp_max_c, 23);
    // the rejected answer was billed too, and the fallback row carries that cost
    assert.equal(r.cost_usd, 0.03);

    const again = await runDaily(farm.id, { crops: [tomato], diseases: DISEASES });
    const s2 = again.evidence.find((e) => e.intent === "STORM_ALERT_GENERAL")!;
    assert.equal(s2.mode, "cache");
    assert.equal(s2.cost_usd, 0);
  });

  test("no crop in the ground: weather and alerts only", async () => {
    setTelegraph(fakeTelegraph());
    const farm = addFarm({ name: "Bare", location: "Ludhiana, Punjab, India", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 1 });
    const r = await runDaily(farm.id, { crops: [tomato], diseases: DISEASES });
    assert.equal(r.crop_stage, undefined);
    assert.ok(!r.alerts.some((a) => a.kind === "disease"));
  });
});

describe("analyzePhoto", () => {
  beforeEach(() => useMemoryDb());

  const fake = (name: string, labels: { label: string; confidence: number }[], avail = true): VisionProvider => ({
    name,
    available: async () => avail,
    analyze: async () => ({ labels, notes: [], evidence: [] }),
  });

  test("first confident provider wins; remedies attached; disease alert stored once", async () => {
    const farm = addFarm({ name: "T", location: "x", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 1, current_crop: "tomato" });
    const providers = [fake("telegraph:IMAGE_CAPTIONING_GENERAL", [], false), fake("local:test", [{ label: "Tomato___Late_blight", confidence: 0.93 }, { label: "Tomato___healthy", confidence: 0.07 }])];
    const r = await analyzePhoto(farm.id, photo("tomato_late_blight.jpg"), { providers, diseases: DISEASES });
    assert.equal(r.provider, "local:test");
    assert.equal(r.healthy, false);
    assert.equal(r.diagnoses[0].rule, "tomato_late_blight");
    assert.deepEqual(r.remedies, lateBlight.remedies);
    await analyzePhoto(farm.id, photo("tomato_late_blight.jpg"), { providers, diseases: DISEASES });
    assert.equal(listAlerts(farm.id).filter((a) => a.kind === "disease").length, 1);
  });

  test("nothing available: manual, healthy null, self-check list, no diagnosis", async () => {
    const farm = addFarm({ name: "T", location: "x", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 1, current_crop: "tomato" });
    const r = await analyzePhoto(farm.id, photo("tomato_healthy.jpg"), { providers: [fake("local:x", [], false)], diseases: DISEASES });
    assert.equal(r.provider, "manual");
    assert.equal(r.healthy, null);
    assert.deepEqual(r.diagnoses, []);
    assert.ok(r.notes.some((n) => n.includes("Late blight: dark water-soaked lesions")));
    assert.equal(listAlerts(farm.id).length, 0);
  });

  test("uncertain reading kept when nothing is confident", async () => {
    const farm = addFarm({ name: "T", location: "x", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 1 });
    const r = await analyzePhoto(farm.id, photo("tomato_healthy.jpg"), { providers: [fake("local:x", [{ label: "Tomato___Late_blight", confidence: 0.3 }, { label: "Tomato___Early_blight", confidence: 0.3 }, { label: "Tomato___healthy", confidence: 0.2 }])], diseases: DISEASES });
    assert.equal(r.provider, "local:x");
    assert.equal(r.healthy, null);
    assert.equal(r.remedies, undefined);
    assert.equal(r.diagnoses.length, 3);
  });

  test("a failing provider degrades to the next", async () => {
    const boom: VisionProvider = { name: "telegraph:X", available: async () => true, analyze: async () => { throw new Error("402"); } };
    const res = await runChain({ source: "https://e/x.jpg", isUrl: true, bytes: Buffer.alloc(1), mime: "image/jpeg", sha256: "0" }, { rules: DISEASES }, [boom, fake("local:y", [{ label: "Tomato___healthy", confidence: 0.9 }])]);
    assert.equal(res.provider, "local:y");
    assert.ok(res.notes.some((n) => n.includes("telegraph:X: failed")));
  });

  test("local model on a fixture photo (skipped when the model is not installed)", { skip: !modelPresent() }, async () => {
    const farm = addFarm({ name: "T", location: "x", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 1 });
    const { localProvider } = await import("../src/vision/local.js");
    const r = await analyzePhoto(farm.id, photo("corn_common_rust.jpg"), { providers: [localProvider], diseases: DISEASES });
    assert.equal(r.provider, "local:plantvillage-mnv3l");
    assert.equal(r.diagnoses[0].label, "Corn_(maize)___Common_rust_");
  });
});

// ---------- harvest projection through climate normals ----------

import { projectHarvest } from "../src/engine/gdd.js";

test("projectHarvest walks the normals instead of extrapolating the recent pace", () => {
  // 60 cold days (5 C mean, base 0 => 5 GDD/day) then warm days (20 GDD/day).
  const normals = [...Array(60).fill(5), ...Array(100).fill(20)];
  const est = projectHarvest(500, "2026-11-12", normals, 0)!;
  // 60 days give 300; the remaining 200 take 10 warm days.
  assert.equal(est.days_remaining, 70);
  assert.equal(est.date, "2027-01-21");
  assert.equal(est.basis, "climate_normals");
});

test("projectHarvest caps hot days, skips days below base and gives up when normals run out", () => {
  assert.equal(projectHarvest(40, "2026-06-01", [40, 40], 10, 30)!.days_remaining, 2); // 40 C counts as 30
  assert.equal(projectHarvest(10, "2026-01-01", [-5, -5, 20], 10)!.days_remaining, 3);
  assert.equal(projectHarvest(1000, "2026-01-01", [5, 5, 5], 0), undefined);
  assert.equal(projectHarvest(0, "2026-01-01", [], 0)!.basis, "mature");
});

// ---------- review fixes: photothermal stages, calendar bounds, negation, bad dates, local date ----------

import { accumulateDev, boundedStage, dayLengthHours, photoperiodFactor, projectMaturity } from "../src/engine/gdd.js";
import { assertedMention, weightedClauses } from "../src/vision/match.js";
import { farmLocalDate } from "../src/stages/monitor.js";

// Wheat as in src/data/crops.json (textbook GDD total, the weakest number in the data).
const wheatRule: CropRule = {
  ...wheat,
  gdd_base_c: 0,
  gdd_to_maturity: 1800,
  cycle_days_min: 90,
  cycle_days_max: 250,
  stages: [
    { name: "Emergence and seedling", gdd_fraction: 0, description: "" },
    { name: "Tillering", gdd_fraction: 0.1, description: "" },
    { name: "Stem elongation", gdd_fraction: 0.3, description: "" },
    { name: "Heading and flowering", gdd_fraction: 0.55, description: "" },
    { name: "Grain filling", gdd_fraction: 0.65, description: "" },
    { name: "Ripening", gdd_fraction: 0.9, description: "" },
  ],
};
// Ludhiana monthly mean temperatures (approximate normals), one value per day from 20 Oct.
function ludhianaMeans(from: string, n: number): number[] {
  const m: Record<number, number> = { 10: 24, 11: 19, 12: 14, 1: 12.5, 2: 15.5, 3: 20.5, 4: 27, 5: 32 };
  return Array.from({ length: n }, (_, i) => m[Number(addDays(from, i).slice(5, 7))] ?? 25);
}

describe("photothermal development and calendar bounds", () => {
  test("day length: Ludhiana solstices and the equator", () => {
    assert.ok(Math.abs(dayLengthHours(30.9, "2026-12-21") - 10.3) < 0.3);
    assert.ok(Math.abs(dayLengthHours(30.9, "2026-06-21") - 14.1) < 0.3);
    assert.ok(Math.abs(dayLengthHours(0, "2026-03-20") - 12.1) < 0.2);
  });

  test("day-length factor slows long-day crops only", () => {
    const f = photoperiodFactor("wheat", 30.9, "2026-12-21");
    assert.ok(f < 0.6 && f >= 0.3, String(f));
    assert.equal(photoperiodFactor("maize", 30.9, "2026-12-21"), 1);
    const days = Array.from({ length: 30 }, (_, i) => ({ date: addDays("2026-11-01", i), tmax: 25, tmin: 10 }));
    const w = accumulateDev(days, wheatRule, 30.9);
    assert.ok(w.dev < w.total * 0.7 && w.photoperiod);
    const m = accumulateDev(days, { ...wheatRule, id: "maize" }, 30.9);
    assert.equal(m.dev, m.total);
  });

  test("a stage cannot start before gdd_fraction x cycle_days_min days", () => {
    // 600 units at day 23 is "Stem elongation" by thermal time; 0.3 x 90 = day 27 at the earliest
    const s = boundedStage(wheatRule, 600, 23);
    assert.equal(s.stage, "Tillering");
    assert.match(s.bound!, /cannot start before day 27/);
    assert.equal(boundedStage(wheatRule, 600, 40).stage, "Stem elongation");
    assert.equal(boundedStage(wheatRule, 600, 40).bound, undefined);
  });

  test("Ludhiana wheat sown 20 Oct: thermal time alone says February, the model says late March to April", () => {
    const sown = "2026-10-20";
    const means = ludhianaMeans(addDays(sown, 1), 300);
    const before = projectHarvest(1800, sown, means, 0, 30)!;
    assert.ok(before.date! < "2027-02-28", before.date!);
    const after = projectMaturity(wheatRule, 30.9, 0, sown, sown, means)!;
    assert.ok(after.date != null && after.date >= "2027-03-20" && after.date <= "2027-04-30", String(after.date));
    // and at day 23 the crop is tillering, not elongating
    const days = Array.from({ length: 24 }, (_, i) => ({ date: addDays(sown, i), tmax: 30, tmin: 16 }));
    const acc = accumulateDev(days, wheatRule, 30.9);
    assert.equal(stageFor(wheatRule, acc.total).stage, "Stem elongation"); // the old answer
    assert.equal(boundedStage(wheatRule, acc.dev, 23).stage, "Tillering");
  });

  test("maturity is held to the minimum cycle and flagged beyond the maximum", () => {
    const fast = projectMaturity({ ...wheatRule, id: "maize", cycle_days_min: 120 }, 0, 0, "2026-01-01", "2026-01-01", Array(300).fill(30))!;
    assert.equal(fast.date, "2026-05-01");
    assert.match(String(fast.basis), /held to the crop's minimum cycle of 120 days/);
    const slow = projectMaturity({ ...wheatRule, id: "maize", cycle_days_max: 100 }, 0, 0, "2026-01-01", "2026-01-01", Array(300).fill(10))!;
    assert.match(String(slow.basis), /beyond the crop's maximum cycle/);
  });
});

describe("negation and hedging in free text", () => {
  const top = (t: string) => scoreText(t, DISEASES)[0];
  test("tricky captions", () => {
    // 1. negated with "no signs of"
    assert.equal(top("This tomato leaf looks healthy and green, with no signs of tomato late blight or any other disease."), undefined);
    assert.ok(textSaysHealthy("This tomato leaf looks healthy and green, with no signs of tomato late blight or any other disease."));
    // 2. plain "there is no"
    assert.equal(top("There is no tomato early blight."), undefined);
    // 3. trailing negation
    assert.equal(top("Late blight is not present on this leaf."), undefined);
    // 4. ruled out / unlikely
    assert.equal(top("Late blight was ruled out by the lab."), undefined);
    assert.equal(top("Late blight is unlikely here."), undefined);
    // 5. two diseases, one negated
    const two = scoreText("Early blight lesions with concentric rings, not late blight.", DISEASES);
    assert.equal(two[0].rule.id, "tomato_early_blight");
    assert.ok(!two.some((h) => h.rule.id === "tomato_late_blight"));
    // 6. hedged mention counts at half weight
    assert.equal(top("Possibly late blight.")!.score, 0.25);
    // 7. "healthy" in one sentence, a disease in another: not healthy, disease found
    const mixed = "The plant looks healthy overall. Some leaves show late blight with dark water-soaked lesions.";
    assert.ok(!textSaysHealthy(mixed));
    assert.equal(top(mixed)!.rule.id, "tomato_late_blight");
    // 8. "free of", "disease-free", "without"
    assert.equal(top("A tomato leaf free of late blight."), undefined);
    assert.ok(textSaysHealthy("A healthy, disease-free tomato leaf without lesions."));
    // 9. "but" starts a new clause: the negation does not reach past it
    assert.equal(top("No early blight, but late blight lesions are visible.")!.rule.id, "tomato_late_blight");
    // 10. "not healthy" is not a healthy statement
    assert.ok(!textSaysHealthy("The leaf is not healthy."));
    assert.equal(weightedClauses("no blight").at(0)!.weights.join(","), "0,0");
  });

  test("a caption-based diagnosis needs 0.8 and never carries chemical remedies", () => {
    const nameOnly = readTextLabels({ labels: [{ label: "tomato_late_blight", confidence: 0.6 }] }, DISEASES, "tomato", "caption");
    assert.equal(nameOnly.status, "uncertain");
    const strong = readTextLabels({ labels: [{ label: "tomato_late_blight", confidence: 0.9 }] }, DISEASES, "tomato", "caption");
    assert.equal(strong.status, "confident");
    assert.equal(strong.withholdChemical, true);
    const model = readTextLabels({ labels: [{ label: "tomato_late_blight", confidence: 0.6 }] }, DISEASES, "tomato", "model");
    assert.equal(model.withholdChemical, true);
    assert.equal(readTextLabels({ labels: [{ label: "tomato_late_blight", confidence: 0.95 }] }, DISEASES, "tomato", "model").withholdChemical, false);
  });

  test("analyzePhoto strips chemical remedies from a caption diagnosis", async () => {
    useMemoryDb();
    const farm = addFarm({ name: "T", location: "x", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 1, current_crop: "tomato" });
    const cap: VisionProvider = { name: "telegraph:IMAGE_CAPTIONING_GENERAL", available: async () => true, analyze: async () => ({ labels: [{ label: "tomato_late_blight", confidence: 0.9 }], notes: [], evidence: [] }) };
    const r = await analyzePhoto(farm.id, photo("tomato_late_blight.jpg"), { providers: [cap], diseases: DISEASES });
    assert.equal(r.healthy, false);
    assert.deepEqual(r.remedies?.chemical, []);
    assert.deepEqual(r.remedies?.cultural, lateBlight.remedies.cultural);
  });

  test("pest news: negated mentions are not hits", () => {
    assert.equal(pestHits({ value: { answer: "Officials said there were no reports of whitefly this season.", result_count: 2 } }, tomato), null);
    assert.equal(pestHits({ value: { answer: "Whitefly is not present in Punjab yet.", result_count: 2 } }, tomato), null);
    assert.deepEqual(pestHits({ value: { answer: "No damage yet, but a whitefly outbreak was confirmed in Bathinda.", result_count: 2 } }, tomato)?.pests, ["whitefly"]);
    assert.ok(assertedMention("tomato leafminer spreads", "tomato leafminer"));
  });
});

describe("bad sowing dates, unreliable coverage, farm-local date", () => {
  let today: string;
  before(() => {
    today = localDate(75.85);
  });
  after(() => {
    globalThis.fetch = realFetch;
    setTelegraph(undefined);
  });
  beforeEach(() => {
    useMemoryDb();
    setTelegraph(fakeTelegraph());
    globalThis.fetch = stubFetch(today) as typeof fetch;
  });
  const farmWith = (sown_on: string) => addFarm({ name: "B", location: "Ludhiana, Punjab, India", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 1, current_crop: "tomato", sown_on });

  test("an unreal sowing date is not tracked", async () => {
    const r = await runDaily(farmWith("2026-02-30").id, { crops: [tomato], diseases: DISEASES });
    assert.equal(r.crop_stage, undefined);
    assert.ok(r.notes!.some((n) => n.includes("not a real calendar date")));
  });

  test("a future sowing date is not tracked", async () => {
    const r = await runDaily(farmWith(addDays(today, 5)).id, { crops: [tomato], diseases: DISEASES });
    assert.equal(r.crop_stage, undefined);
    assert.ok(r.notes!.some((n) => n.includes("after today")));
  });

  test("when the backfill fails, the stage is flagged unreliable and no harvest date is given", async () => {
    const base = stubFetch(today);
    globalThis.fetch = (async (input: string | URL | Request) => {
      const u = String(input instanceof Request ? input.url : input);
      if (u.includes("archive-api") || u.includes("past_days")) return new Response("down", { status: 503 });
      return base(input);
    }) as typeof fetch;
    const r = await runDaily(farmWith(addDays(today, -60)).id, { crops: [tomato], diseases: DISEASES });
    assert.match(r.crop_stage!.stage, /unreliable/);
    assert.equal(r.crop_stage!.est_harvest, undefined);
    assert.ok(r.notes!.some((n) => n.startsWith("UNRELIABLE")));
  });

  test("farmLocalDate is the date runDaily logs under, also west of Greenwich", async () => {
    const west = addFarm({ name: "Iowa", location: "Ames, Iowa, USA", lat: 42.03, lon: -93.62, country: "US", currency: "USD", area_ha: 1 });
    const r = await runDaily(west.id, { crops: [tomato], diseases: DISEASES });
    assert.equal(r.date, farmLocalDate(west));
    assert.equal(farmLocalDate({ lon: -93.62 }, new Date("2026-11-12T03:00:00Z")), "2026-11-11");
    assert.equal(farmLocalDate({ lon: 75.85 }, new Date("2026-11-12T20:00:00Z")), "2026-11-13");
    const row = db().prepare("SELECT date FROM weather_log WHERE farm_id = ?").get(west.id) as { date: string };
    assert.equal(row.date, farmLocalDate(west));
  });
});

// Plan stage tests: the pure scoring engine, the fallback parsers, and one
// end-to-end runPlan with a stubbed fetch and a fake Telegraph client (no network).

import { test } from "node:test";
import assert from "node:assert/strict";
import type { CropRule, RotationRule } from "../src/types.js";
import type { NormalDay } from "../src/fallback/weather.js";
import { dayStormRisk, forecastToIntent, normalYears, stormFromForecast, stormLevel } from "../src/fallback/weather.js";
import { parseSoilGrids, textureClass } from "../src/fallback/soil.js";
import { intermediaries, keywordHits, rankCrops, rotationEffects, scoreCrop, sowWindow, textureScore, trapezoid, weightedScore, WEIGHTS } from "../src/engine/cropScore.js";

function crop(o: Partial<CropRule> = {}): CropRule {
  return {
    id: "testcrop", name: "Test crop", scientific: "Testus", category: "cereal", family: "Poaceae",
    temp_opt_min: 15, temp_opt_max: 25, temp_abs_min: 5, temp_abs_max: 35,
    rain_opt_min: 300, rain_opt_max: 800, rain_abs_min: 150, rain_abs_max: 1500,
    ph_opt_min: 6, ph_opt_max: 7.5, ph_abs_min: 5, ph_abs_max: 8.5,
    soil_textures: ["medium"], cycle_days_min: 90, cycle_days_max: 150, gdd_base_c: 0, gdd_to_maturity: 1800,
    stages: [{ name: "emergence", gdd_fraction: 0, description: "" }],
    nitrogen_fixer: false, frost_tolerant: true, drought_tolerance: "medium", waterlogging_tolerance: "medium", ozone_sensitivity: "medium",
    intercrops: [], key_pests: ["fall armyworm"], typical_yield_t_ha: 3, hs_code: "100199", shipping: "bulk_dry", shelf_life_days: 365, sources: [],
    ...o,
  };
}

/** A flat season: every day the same mean/min temperature and rain. */
const flat = (t: number, rainPerDay: number, n = 400, tmin = t - 6, frost = 0): NormalDay[] => Array.from({ length: n }, () => ({ t_mean_c: t, t_min_c: tmin, precip_mm: rainPerDay, frost_prob: frost }));

const START = "2026-11-12";

test("trapezoid: 1 inside optimal, linear to 0 at absolute limits, 0 outside", () => {
  assert.equal(trapezoid(20, 5, 15, 25, 35), 1);
  assert.equal(trapezoid(10, 5, 15, 25, 35), 0.5);
  assert.equal(trapezoid(30, 5, 15, 25, 35), 0.5);
  assert.equal(trapezoid(5, 5, 15, 25, 35), 0);
  assert.equal(trapezoid(40, 5, 15, 25, 35), 0);
  assert.equal(trapezoid(15, 15, 15, 25, 35), 1); // degenerate edge
});

test("weightedScore renormalises over the factors present", () => {
  assert.equal(weightedScore([{ score: 1, weight: 0.3 }, { score: 0, weight: 0.1 }]), 75);
  assert.equal(weightedScore([{ score: 1, weight: 0.3 }]), 100);
  // Missing soil drops the soil factors (it is not scored as 0 or 1): the score
  // without soil sits between the scores with very bad and with perfect soil.
  const inp = { start: START, season: flat(20, 4) };
  const without = scoreCrop(crop(), inp);
  const withGood = scoreCrop(crop(), { ...inp, soil: { ph: 6.75, texture: "medium" } });
  const withBad = scoreCrop(crop(), { ...inp, soil: { ph: 9.5, texture: "light" } });
  assert.ok(without.ok && withGood.ok && withBad.ok);
  assert.ok(withGood.candidate.score >= without.candidate.score);
  assert.ok(withBad.candidate.score < without.candidate.score);
  assert.ok(!without.candidate.factors.some((f) => f.factor === "ph"));
  const sum = without.candidate.factors.filter((f) => f.weight > 0).reduce((s, f) => s + f.weight, 0);
  assert.ok(Math.abs(sum - 1) < 0.02, `renormalised weights sum to 1, got ${sum}`);
});

test("weights sum to 1", () => {
  assert.ok(Math.abs(Object.values(WEIGHTS).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test("hard limits reject with a reason", () => {
  const cold = scoreCrop(crop(), { start: START, season: flat(2, 3) });
  assert.ok(!cold.ok && /Too cold to establish/.test(cold.why));
  const wet = scoreCrop(crop(), { start: START, season: flat(20, 20) });
  assert.ok(!wet.ok && /above the crop's absolute maximum/.test(wet.why));
  const frost = scoreCrop(crop({ frost_tolerant: false }), { start: START, season: flat(20, 3, 400, 0, 0.1) });
  assert.ok(!frost.ok && /Frost-sensitive/.test(frost.why));
  const slow = scoreCrop(crop({ gdd_base_c: 10, gdd_to_maturity: 3000 }), { start: START, season: flat(20, 3) });
  assert.ok(!slow.ok && /Would not mature/.test(slow.why));
});

test("rain below minimum: penalty when irrigation unknown, rejection when rain-fed, full score when irrigated", () => {
  const season = flat(20, 0.1); // ~9 mm + 50 mm stored over a 90-day cycle, below the scaled minimum (150 x 90/150 = 90 mm)
  const unknown = scoreCrop(crop(), { start: START, season });
  const rainfed = scoreCrop(crop(), { start: START, season, irrigated: false });
  const irrigated = scoreCrop(crop(), { start: START, season, irrigated: true });
  assert.ok(unknown.ok && irrigated.ok && !rainfed.ok);
  assert.equal(unknown.candidate.factors.find((f) => f.factor === "water")!.score, 0);
  assert.ok(unknown.candidate.factors.some((f) => f.factor === "rain_deficit"));
  assert.ok(unknown.candidate.risks.some((r) => /Needs irrigation/.test(r)));
  assert.equal(irrigated.candidate.factors.find((f) => f.factor === "water")!.score, 1);
  assert.ok(irrigated.candidate.score > unknown.candidate.score);
});

test("texture score: listed 1, one class away 0.5, two away 0.1", () => {
  assert.equal(textureScore("medium", ["medium"]), 1);
  assert.equal(textureScore("light", ["medium"]), 0.5);
  assert.equal(textureScore("light", ["heavy"]), 0.1);
});

test("rotation rules add points and show in factors", () => {
  const rice = crop({ id: "rice", name: "Rice", family: "Poaceae" });
  const pulse = crop({ id: "chickpea", name: "Chickpea", family: "Fabaceae", category: "pulse", nitrogen_fixer: true });
  const rules: RotationRule[] = [
    { id: "cereal_after_cereal", previous: { category: "cereal" }, next: { category: "cereal" }, effect: -6, reason: "cereal after cereal builds up root disease", source: "x" },
    { id: "legume_after_cereal", previous: { category: "cereal" }, next: { nitrogen_fixer: true }, effect: 5, reason: "legume restores N", source: "x" },
  ];
  assert.deepEqual(rotationEffects(rice, pulse, rules).map((r) => r.points), [5]);
  assert.deepEqual(rotationEffects(rice, crop({ id: "wheat" }), rules).map((r) => r.points), [-6]);
  assert.deepEqual(rotationEffects(rice, rice, []).map((r) => r.points), [-5]); // default same-crop rule
  const inp = { start: START, season: flat(12, 4) }; // below optimal, so the score is not capped at 100
  const a = scoreCrop(pulse, inp);
  const b = scoreCrop(pulse, { ...inp, previous: rice, rotations: rules });
  assert.ok(a.ok && b.ok);
  assert.equal(Math.round((b.candidate.score - a.candidate.score) * 10) / 10, 5);
  assert.ok(b.candidate.factors.some((f) => f.factor === "rotation" && /\+5 points/.test(f.why)));
});

test("keyword rules: pest named, negation ignored, waterlogging seen", () => {
  const c = crop({ waterlogging_tolerance: "low" });
  const hits = keywordHits(c, { pest: { text: "Farmers in the district report fall armyworm damage on maize. Rains were normal.", ask_id: 7 } });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, "pest_named");
  assert.equal(hits[0].points, -8);
  assert.match(hits[0].sentence, /fall armyworm/);
  // last-word match ("armyworm") and plural prefix match ("locusts")
  assert.equal(keywordHits(c, { pest: { text: "Armyworms spotted. Desert locusts moving east.", ask_id: 1 } }).map((h) => h.rule).join(","), "pest_named,locusts");
  // negated sentence is ignored
  assert.equal(keywordHits(c, { pest: { text: "There are no locust swarms or armyworm reports this month.", ask_id: 1 } }).length, 0);
  const sat = keywordHits(c, { satellite: { text: "Fields show standing water and waterlogging in low patches.", ask_id: 3 } });
  assert.equal(sat[0].rule, "waterlogging_seen");
  assert.equal(sat[0].points, -6);
  // visible in the candidate with the triggering sentence
  const r = scoreCrop(c, { start: START, season: flat(20, 4), text: { pest: { text: "Fall armyworm outbreak reported.", ask_id: 9 } } });
  assert.ok(r.ok);
  assert.ok(r.candidate.factors.some((f) => f.factor === "keyword:pest_named" && /ask #9/.test(f.why) && /Fall armyworm outbreak/.test(f.why)));
  assert.ok(r.candidate.risks.some((x) => /fall armyworm/.test(x)));
});

test("sow window is delayed past a severe storm day and frost", () => {
  const c = crop({ frost_tolerant: false });
  const daily = Array.from({ length: 10 }, (_, i) => ({ date: `2026-11-${String(12 + i).padStart(2, "0")}`, temp_min_c: i === 1 ? -1 : 8 }));
  const w = sowWindow(c, { start: START, forecast: { daily }, storm: { risk_score: 0.8, risk_level: "SEVERE", days: [{ date: "2026-11-14", level: "SEVERE" }] } }, 100);
  assert.equal(w.from, "2026-11-15");
  assert.match(w.delay_reason!, /frost|storm/);
  assert.equal(w.harvest_from, "2027-02-23");
  const calm = sowWindow(c, { start: START }, 100);
  assert.equal(calm.from, START);
});

test("intermediaries favour nitrogen fixers after a cereal", () => {
  const wheat = crop({ id: "wheat", name: "Wheat", intercrops: ["pea"] });
  const pea = crop({ id: "pea", name: "Pea", family: "Fabaceae", category: "pulse", nitrogen_fixer: true, cycle_days_min: 60, cycle_days_max: 90, gdd_to_maturity: 1000 });
  const radish = crop({ id: "radish", name: "Radish", family: "Brassicaceae", category: "vegetable", cycle_days_min: 30, cycle_days_max: 50, gdd_to_maturity: 600 });
  const out = intermediaries(wheat, 120, [wheat, pea, radish], { start: START, season: flat(18, 3, 540) });
  assert.equal(out[0].crop, "pea");
  assert.equal(out[0].role, "intermediary");
  assert.ok(out[0].factors.some((f) => f.factor === "nitrogen"));
  assert.ok(out.some((c) => c.crop === "radish" && /after the Wheat harvest/.test(c.sow_window)));
});

test("rankCrops sorts best first and lists rejections", () => {
  const { ranked, rejected } = rankCrops([crop({ id: "a", name: "A" }), crop({ id: "b", name: "B", temp_opt_min: 22, temp_opt_max: 30 }), crop({ id: "c", name: "C", temp_abs_min: 25 })], { start: START, season: flat(20, 4) });
  assert.deepEqual(ranked.map((r) => r.candidate.crop), ["a", "b"]);
  assert.equal(rejected[0].crop, "c");
});

test("storm derivation and soil parsing", () => {
  assert.equal(dayStormRisk({ gust_max_kmh: 70, precip_mm: 0, weather_code: 0 }), 0.5);
  assert.equal(dayStormRisk({ gust_max_kmh: 20, precip_mm: 40, weather_code: 0 }), 0.5);
  assert.equal(dayStormRisk({ gust_max_kmh: 20, precip_mm: 0, weather_code: 99 }), 0.8);
  assert.equal(stormLevel(0.8), "SEVERE");
  const s = stormFromForecast("X", [{ date: "2026-11-12", temp_max_c: 20, temp_min_c: 10, precip_mm: 5, precip_prob_pct: 50, wind_max_kmh: 20, gust_max_kmh: 100, weather_code: 3 }]);
  assert.equal(s.risk_level, "SEVERE");
  const f = forecastToIntent("X", [{ date: "2026-11-12", temp_max_c: 20, temp_min_c: 10, precip_mm: 5, precip_prob_pct: 50, wind_max_kmh: 20, gust_max_kmh: 30, weather_code: 81 }]);
  assert.equal(f.temp_max_c, 20);
  assert.doesNotMatch(String(f.condition), /snow/);
  assert.equal(textureClass(40, 20), "heavy");
  assert.equal(textureClass(10, 80), "light");
  assert.equal(textureClass(20, 40), "medium");
  assert.equal(textureClass(20, 40, 150), "organic");
  assert.equal(parseSoilGrids(soilBody(null), 1, 2), null);
  const v = parseSoilGrids(soilBody(65), 1, 2)!;
  assert.equal(v.ph, 6.5);
  assert.equal(v.clay_pct, 25);
  assert.equal(v.texture, "medium");
  assert.deepEqual(normalYears("2026-11-12", 540, 5, new Date("2026-11-12T00:00:00Z")), [2020, 2021, 2022, 2023, 2024]);
});

function soilBody(ph: number | null) {
  const layer = (name: string, v: number | null, f = 10) => ({ name, unit_measure: { d_factor: f }, depths: ["0-5cm", "5-15cm", "15-30cm"].map((label) => ({ label, values: { mean: v } })) });
  return { properties: { layers: [layer("phh2o", ph), layer("clay", ph == null ? null : 250), layer("sand", ph == null ? null : 400), layer("silt", ph == null ? null : 350), layer("soc", ph == null ? null : 150)] } };
}

// ---------- end to end ----------

test("runPlan end to end with stubbed fetch and a fake Telegraph client", async () => {
  const { useMemoryDb, addFarm, latestReport } = await import("../src/db.js");
  const { setTelegraph } = await import("../src/gateway.js");
  const { runPlan } = await import("../src/stages/plan.js");
  useMemoryDb();
  const quotes: string[] = [];
  setTelegraph({
    canPay: false,
    spentUsd: 0,
    maxSpendUsd: 1,
    account: undefined,
    quote: async (req: { intent?: string }) => {
      quotes.push(req.intent!);
      if (req.intent === "SOIL_PROPERTY_LOOKUP" || req.intent === "SEASONAL_CLIMATE_NORMAL" || req.intent === "AIR_QUALITY_INDEX_GENERAL") throw new Error("intent has no input schema");
      return { amountUusdc: 10000, priceUsd: 0.01, schemes: ["exact"] };
    },
    ask: async () => {
      throw new Error("should not pay");
    },
  } as any);

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.pathname === "/v1/elevation") return json({ elevation: [250] });
    if (url.hostname === "api.open-meteo.com") {
      const time = Array.from({ length: 10 }, (_, i) => `2026-11-${String(12 + i).padStart(2, "0")}`);
      return json({ daily: { time, temperature_2m_max: time.map(() => 24), temperature_2m_min: time.map(() => 10), precipitation_sum: time.map((_, i) => (i === 2 ? 80 : 0)), precipitation_probability_max: time.map(() => 20), wind_speed_10m_max: time.map(() => 10), wind_gusts_10m_max: time.map(() => 20), weather_code: time.map((_, i) => (i === 2 ? 95 : 1)) } });
    }
    if (url.hostname === "archive-api.open-meteo.com") {
      const from = Date.parse(url.searchParams.get("start_date")! + "T00:00:00Z");
      const to = Date.parse(url.searchParams.get("end_date")! + "T00:00:00Z");
      const time: string[] = [];
      for (let t = from; t <= to; t += 86400_000) time.push(new Date(t).toISOString().slice(0, 10));
      return json({ daily: { time, temperature_2m_mean: time.map(() => 18), temperature_2m_min: time.map(() => 9), precipitation_sum: time.map(() => 3) } });
    }
    if (url.hostname === "air-quality-api.open-meteo.com") return json({ current: { time: "2026-11-12T00:00", us_aqi: 60, pm2_5: 15, pm10: 30, ozone: 50 } });
    if (url.hostname === "rest.isric.org") return json(soilBody(65));
    throw new Error("unexpected fetch " + url);
  }) as typeof fetch;

  try {
    const farm = addFarm({ name: "T", location: "Testville, Testland", lat: 10, lon: 20, country: "TT", currency: "USD", area_ha: 1, previous_crop: "rice" });
    const rice = crop({ id: "rice", name: "Rice", temp_abs_min: 20, rain_abs_min: 1000, rain_opt_min: 1200, rain_opt_max: 2000, rain_abs_max: 4000 });
    const wheat = crop({ id: "wheat", name: "Wheat", intercrops: ["chickpea"] });
    const chickpea = crop({ id: "chickpea", name: "Chickpea", family: "Fabaceae", category: "pulse", nitrogen_fixer: true, key_pests: ["pod borer"] });
    const rules: RotationRule[] = [{ id: "legume_after_cereal", previous: { category: "cereal" }, next: { nitrogen_fixer: true }, effect: 5, reason: "legume restores N", source: "x" }];
    const report = await runPlan(farm.id, { season_start: new Date().toISOString().slice(0, 10), crops: [rice, wheat, chickpea], rotations: rules });

    assert.equal(report.main[0].crop, "chickpea"); // rotation bonus after rice
    assert.ok(report.main.some((c) => c.crop === "wheat"));
    assert.ok(report.rejected.some((r) => r.crop === "rice" && /Too cold/.test(r.why)));
    assert.equal(report.evidence.length, 10); // 8 conditions + elevation + explain
    assert.equal(report.cost_usd, 0);
    assert.ok(report.evidence.every((b) => b.ask_id > 0));
    assert.equal((report.conditions.soil_ph as any).value, 6.5);
    assert.equal(typeof (report.conditions.soil_ph as any).ask_id, "number");
    assert.equal((report.conditions.storm_10d_risk_level as any).value, "SEVERE");
    assert.ok(report.alerts.some((a) => /Storm risk SEVERE/.test(a)));
    assert.ok(report.main[0].risks.some((r) => /Sowing delayed/.test(r)));
    assert.ok(report.assumptions.some((a) => /Pest and disease news unavailable/.test(a)));
    assert.ok(report.assumptions.some((a) => /free public fallback/.test(a)));
    // R4-03: routing notes are printed whole, not cut mid-word.
    assert.ok(report.assumptions.some((a) => /Seasonal outlook .*see src\/routing\.ts\): left out/.test(a)), report.assumptions.join("\n"));
    assert.ok(!report.assumptions.some((a) => /see src\/\)/.test(a)));
    assert.match(report.summary, /Chickpea/);
    assert.ok(quotes.includes("SOIL_PROPERTY_LOOKUP"));
    assert.ok(latestReport(farm.id, "plan"));
  } finally {
    globalThis.fetch = realFetch;
    setTelegraph(undefined);
  }
});

// A plan made without season climate would rank tropical crops in winter, so
// the stage must refuse instead (this happened once in a live run, when the
// weather archive returned a 500).
test("runPlan recommends nothing when the season climate cannot be fetched", async () => {
  const { useMemoryDb, addFarm } = await import("../src/db.js");
  const { setTelegraph } = await import("../src/gateway.js");
  const { runPlan } = await import("../src/stages/plan.js");
  useMemoryDb();
  setTelegraph({ canPay: false, spentUsd: 0, maxSpendUsd: 1, account: undefined, quote: async () => ({ amountUusdc: 10000, priceUsd: 0.01, schemes: ["exact"] }), ask: async () => { throw new Error("should not pay"); } } as any);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: true, reason: "Something went wrong." }), { status: 500 })) as typeof fetch;
  try {
    const farm = addFarm({ name: "t", location: "Ludhiana, India", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 1 });
    const r = await runPlan(farm.id, { explain: false });
    assert.equal(r.main.length, 0);
    assert.equal(r.intermediary.length, 0);
    assert.match(r.summary, /No crop recommendation/);
    assert.ok(r.alerts.some((a) => /No recommendation/.test(a)));
    assert.ok(r.assumptions.some((a) => /Season climate unavailable/.test(a)));
  } finally {
    globalThis.fetch = realFetch;
    setTelegraph(undefined);
  }
});

// ---------- winter survival, ties, land check, soil deadline, season start ----------

import { centred, compareCandidates, topTies, winterHardiness } from "../src/engine/cropScore.js";
import { soilGrids } from "../src/fallback/soil.js";
import { validateSeasonStart } from "../src/engine/season.js";

/** A season built day by day. */
const shaped = (n: number, f: (i: number) => { t: number; tmin: number; rain?: number }): NormalDay[] =>
  Array.from({ length: n }, (_, i) => {
    const d = f(i);
    return { t_mean_c: d.t, t_min_c: d.tmin, precip_mm: d.rain ?? 2.5, frost_prob: d.tmin <= 0 ? 0.9 : d.tmin <= 3 ? 0.2 : 0 };
  });
/** Continental (Kansas-like) year from a given day of year: mean = 12 - 15 cos, coldest mid-January. */
const continental = (startDoy: number) => shaped(540, (i) => {
  const doy = (startDoy + i) % 365;
  const t = 12.5 - 15 * Math.cos((2 * Math.PI * (doy - 15)) / 365);
  return { t, tmin: t - 8 };
});
/** Punjab-like winter: mean 11-24 C, coldest fortnight minimum about 6 C, no frost. */
const subtropical = shaped(540, (i) => {
  const doy = (316 + i) % 365;
  const t = 22 - 11 * Math.cos((2 * Math.PI * (doy - 15)) / 365);
  return { t, tmin: t - 6 };
});

test("winter survival: tender crops fail a continental winter but pass a Punjab one; late sowing is refused", () => {
  const wheat = crop({ id: "wheat", name: "Wheat", category: "cereal", temp_abs_min: 5, temp_opt_min: 15, temp_opt_max: 23, temp_abs_max: 27, rain_abs_min: 100, rain_opt_min: 200, gdd_base_c: 0, gdd_to_maturity: 1800, cycle_days_max: 280 });
  const berseem = crop({ id: "berseem", name: "Berseem", category: "forage", family: "Fabaceae", temp_abs_min: 3, gdd_base_c: 5, gdd_to_maturity: 1000, cycle_days_max: 270, rain_abs_min: 100, rain_opt_min: 200 });
  assert.equal(winterHardiness(wheat).cls, "hardy");
  assert.equal(winterHardiness(berseem).cls, "tender");
  assert.equal(winterHardiness(crop({ frost_tolerant: false })).cls, "sensitive");
  // Sown 1 October (day 274) in a continental climate: wheat establishes and survives, berseem is winter-killed.
  const oct = continental(274);
  const w = scoreCrop(wheat, { start: "2026-10-01", season: oct });
  assert.ok(w.ok, w.ok ? "" : w.why);
  const b = scoreCrop(berseem, { start: "2026-10-01", season: oct });
  assert.ok(!b.ok && /Winter-kill|Too much frost/.test(b.why), b.ok ? "berseem passed" : b.why);
  // Sown 12 November (day 316): too late for anything to harden before winter.
  const nov = continental(316);
  const wl = scoreCrop(wheat, { start: START, season: nov });
  assert.ok(!wl.ok && /Too late to establish before winter|Too cold/.test(wl.why), wl.ok ? "wheat passed" : wl.why);
  // Punjab-like winter: both pass.
  assert.ok(scoreCrop(berseem, { start: START, season: subtropical }).ok);
  assert.ok(scoreCrop(wheat, { start: START, season: subtropical }).ok);
});

test("centred scoring discriminates inside the optimal range", () => {
  assert.equal(centred(20, 5, 15, 25, 35), 1);
  assert.equal(centred(17.5, 5, 15, 25, 35), 1); // broad top: the middle 60% of the optimum all score 1
  assert.ok(Math.abs(centred(16, 5, 15, 25, 35) - 0.95) < 1e-9);
  assert.ok(Math.abs(centred(15, 5, 15, 25, 35) - 0.9) < 1e-9);
  assert.ok(Math.abs(centred(10, 5, 15, 25, 35) - 0.45) < 1e-9);
  // Two crops both "inside the optimum": the one sitting at the centre scores higher.
  const mid = scoreCrop(crop({ id: "mid", name: "Mid" }), { start: START, season: flat(20, 4) });
  const edge = scoreCrop(crop({ id: "edge", name: "Edge", temp_opt_min: 20, temp_opt_max: 30 }), { start: START, season: flat(20, 4) });
  assert.ok(mid.ok && edge.ok && mid.candidate.score > edge.candidate.score);
});

test("ties: equal scores are ordered by the weakest factor, and reported as ties", () => {
  const f = (factor: string, score: number) => ({ factor, score, weight: 0.5, why: "" });
  const base = { role: "main" as const, sow_window: "", expected_harvest: "", risks: [] as string[] };
  const a = { ...base, crop: "a", name: "Aaa", score: 90, factors: [f("t", 1), f("w", 0.6)] };
  const z = { ...base, crop: "z", name: "Zzz", score: 90, factors: [f("t", 0.8), f("w", 0.8)] };
  const c = { ...base, crop: "c", name: "Ccc", score: 85, factors: [f("t", 1), f("w", 1)] };
  const sorted = [a, c, z].sort(compareCandidates);
  assert.deepEqual(sorted.map((x) => x.crop), ["z", "a", "c"]); // not alphabetical: Zzz's weakest factor is better
  assert.deepEqual(topTies(sorted).map((x) => x.crop), ["z", "a"]);
});

test("validateSeasonStart refuses unreal dates and far-off starts", () => {
  const today = "2026-11-12";
  assert.equal(validateSeasonStart(undefined, today), undefined);
  assert.equal(validateSeasonStart("2026-12-01", today), undefined);
  assert.match(validateSeasonStart("garbage", today)!, /not a real calendar date/);
  assert.match(validateSeasonStart("2026-99-99", today)!, /not a real calendar date/);
  assert.match(validateSeasonStart("2026-02-30", today)!, /not a real calendar date/);
  assert.match(validateSeasonStart("1900-01-01", today)!, /in the past/);
  assert.match(validateSeasonStart("2028-01-01", today)!, /ahead/);
});

test("soilGrids gives up at its deadline and tells no-data from failure", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = ((_: unknown, init?: RequestInit) => new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted"))))) as typeof fetch;
    const t0 = Date.now();
    const r = await soilGrids(10, 20, 300);
    assert.equal(r.status, "failed");
    assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
    globalThis.fetch = (async () => new Response(JSON.stringify(soilBody(null)), { status: 200 })) as typeof fetch;
    const n = await soilGrids(10, 20, 5000);
    assert.equal(n.status, "no_data");
    assert.equal(n.tried.length, 5);
  } finally {
    globalThis.fetch = realFetch;
  }
});

/** Fake client + stubbed fetch for land-check runs: `elev` is the elevation API's raw body. */
async function landRun(elevBody: string, soilPh: number | null | "fail", lat: number, lon: number, moisture: number | null = 0.25) {
  const { useMemoryDb, addFarm } = await import("../src/db.js");
  const { setTelegraph } = await import("../src/gateway.js");
  const { runPlan } = await import("../src/stages/plan.js");
  useMemoryDb();
  setTelegraph({ canPay: false, spentUsd: 0, maxSpendUsd: 1, account: undefined, quote: async () => ({ amountUusdc: 10000, priceUsd: 0.01, schemes: ["exact"] }), ask: async () => { throw new Error("should not pay"); } } as any);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (url.pathname === "/v1/elevation") return new Response(elevBody, { status: 200 });
    if (url.searchParams.get("current") === "soil_moisture_0_to_1cm") {
      if (moisture === null) return new Response("{}", { status: 503 });
      return json(url.searchParams.get("latitude")!.split(",").map(() => ({ current: { soil_moisture_0_to_1cm: moisture } })));
    }
    if (url.hostname === "rest.isric.org") return soilPh === "fail" ? new Response("{}", { status: 503 }) : json(soilBody(soilPh));
    if (url.hostname === "api.open-meteo.com") {
      const time = Array.from({ length: 10 }, (_, i) => `2026-11-${String(12 + i).padStart(2, "0")}`);
      return json({ daily: { time, temperature_2m_max: time.map(() => 28), temperature_2m_min: time.map(() => 22), precipitation_sum: time.map(() => 1), precipitation_probability_max: time.map(() => 20), wind_speed_10m_max: time.map(() => 10), wind_gusts_10m_max: time.map(() => 20), weather_code: time.map(() => 1) } });
    }
    if (url.hostname === "archive-api.open-meteo.com") {
      const from = Date.parse(url.searchParams.get("start_date")! + "T00:00:00Z");
      const to = Date.parse(url.searchParams.get("end_date")! + "T00:00:00Z");
      const time: string[] = [];
      for (let t = from; t <= to; t += 86400_000) time.push(new Date(t).toISOString().slice(0, 10));
      return json({ daily: { time, temperature_2m_mean: time.map(() => 20), temperature_2m_min: time.map(() => 12), precipitation_sum: time.map(() => 3) } });
    }
    if (url.hostname === "air-quality-api.open-meteo.com") return json({ current: { us_aqi: 20, pm2_5: 5, ozone: 40 } });
    throw new Error("unexpected fetch " + url);
  }) as typeof fetch;
  try {
    const farm = addFarm({ name: "x", location: "Somewhere", lat, lon, country: "XX", currency: "USD", area_ha: 1 });
    return await runPlan(farm.id, { explain: false, crops: [crop({ id: "a", name: "A" })], rotations: [] });
  } finally {
    globalThis.fetch = realFetch;
    setTelegraph(undefined);
  }
}

test("land check: open sea and the pole are refused, a polder below sea level is not", async () => {
  const sea = await landRun('{"elevation":[0.0]}', null, 0, -140, null);
  assert.equal(sea.main.length, 0);
  assert.match(sea.summary, /Not farmland/);
  const pole = await landRun('{"elevation":[nan]}', null, 90, 0, null);
  assert.match(pole.summary, /Not farmland/);
  const polder = await landRun('{"elevation":[-5.0]}', null, 52.5, 5.5);
  assert.ok(polder.main.length > 0, polder.summary);
  const coast = await landRun('{"elevation":[0.0]}', 70, 22.5, 90.3); // sea level but soil answered: land
  assert.ok(coast.main.length > 0, coast.summary);
  // SoilGrids down: open sea all around is still refused; a 0 m point with land 5 km away is not.
  const seaNoSoil = await landRun('{"elevation":[0.0,0.0,0.0,0.0,0.0]}', "fail", 0, -140, null);
  // A lake far above sea level: the models' soil moisture is exactly 0 there.
  const lake = await landRun('{"elevation":[1133,1133,1133,1133,1133]}', "fail", -1.0, 33.0, 0);
  assert.match(lake.summary, /Not farmland: the weather models treat/);
  // A desert is dry but still land (Sahara reads 0.01).
  const desert = await landRun('{"elevation":[400,400,400,400,400]}', "fail", 23, 12, 0.01);
  assert.doesNotMatch(desert.summary, /Not farmland/);
  assert.match(seaNoSoil.summary, /Not farmland/);
  const shore = await landRun('{"elevation":[0.0,3.0,0.0,0.0,0.0]}', "fail", 52.37, 4.6);
  assert.ok(shore.main.length > 0, shore.summary);
});

test("runPlan throws on an invalid season start", async () => {
  const { useMemoryDb, addFarm } = await import("../src/db.js");
  const { runPlan } = await import("../src/stages/plan.js");
  useMemoryDb();
  const farm = addFarm({ name: "x", location: "X", lat: 1, lon: 1, country: "XX", currency: "USD", area_ha: 1 });
  await assert.rejects(runPlan(farm.id, { season_start: "2026-99-99" }), /not a real calendar date/);
  await assert.rejects(runPlan(farm.id, { season_start: "1900-01-01" }), /in the past/);
});

test("soft cap keeps order above 90 without reaching 100; storm thresholds scale with a wet season", async () => {
  const { softCap } = await import("../src/engine/cropScore.js");
  assert.equal(softCap(80), 80);
  assert.ok(softCap(95) < softCap(105) && softCap(105) < softCap(120) && softCap(200) < 100);
  const day = { gust_max_kmh: 20, precip_mm: 30, weather_code: 95 };
  assert.equal(dayStormRisk(day), 0.6); // dry climate: HIGH
  assert.equal(stormLevel(dayStormRisk(day, { mean_daily_rain_mm: 8 })), "MODERATE"); // tropical wet season
  assert.equal(dayStormRisk({ ...day, weather_code: 99 }, { mean_daily_rain_mm: 8 }), 0.8); // hail still counts
});

// ---------- crop-calendar regression tests ----------
// Season normals saved from the Open-Meteo archive (5-year averages, 540 days
// from the start date) in test/fixtures/plan-normals/. The ranking is checked
// against published crop calendars with the real rule database, the way the
// plan stage ranks: cover and forage crops excluded, unknown irrigation as rain-fed.

import { readFileSync } from "node:fs";
import { crops as realCrops, rotations as realRotations } from "../src/data/index.js";
import { FODDER_CATEGORIES, LARGE_RAINFED_HA, LARGE_RAINFED_HORT_POINTS } from "../src/engine/cropScore.js";

function calendarTop(fixture: string, o: { previous?: string; irrigated: boolean; area_ha: number }, n: number): string[] {
  const f = JSON.parse(readFileSync(new URL(`./fixtures/plan-normals/${fixture}.json`, import.meta.url), "utf8"));
  const season: NormalDay[] = f.t_mean_c.map((t: number, i: number) => ({ t_mean_c: t, t_min_c: f.t_min_c[i], precip_mm: f.precip_mm[i], frost_prob: f.frost_prob[i] }));
  const pool = realCrops.filter((c) => c.category !== "cover" && !FODDER_CATEGORIES.includes(c.category));
  const { ranked } = rankCrops(pool, { start: f.start, season, irrigated: o.irrigated, area_ha: o.area_ha, previous: realCrops.find((c) => c.id === o.previous), rotations: realRotations });
  return ranked.slice(0, n).map((r) => r.candidate.crop);
}
const hasCrops = realCrops.length > 30;

test("calendar: Ames, Iowa, 25 April, rain-fed: maize and soybean lead; the rotation partner of last year's crop is in the top 3", { skip: !hasCrops }, () => {
  const top = calendarTop("ames-apr25", { irrigated: false, area_ha: 50 }, 3);
  assert.ok(top.includes("maize") && top.includes("soybean"), top.join());
  assert.ok(calendarTop("ames-apr25", { previous: "maize", irrigated: false, area_ha: 50 }, 3).includes("soybean"));
  assert.equal(calendarTop("ames-apr25", { previous: "soybean", irrigated: false, area_ha: 50 }, 1)[0], "maize");
});

test("calendar: Ludhiana, 12 November, irrigated, after rice: rabi crops, nothing tropical", { skip: !hasCrops }, () => {
  const top = calendarTop("ludhiana-nov12", { previous: "rice", irrigated: true, area_ha: 2 }, 5);
  assert.ok(top.some((c) => ["wheat", "mustard_rapeseed", "chickpea", "potato"].includes(c)), top.join());
  assert.ok(!top.some((c) => ["cassava", "sugarcane", "ginger", "turmeric", "rice", "banana", "sweet_potato"].includes(c)), top.join());
});

test("calendar: Can Tho, Mekong delta, 1 July (wet season): rice leads", { skip: !hasCrops }, () => {
  const top = calendarTop("cantho-jul01", { irrigated: false, area_ha: 1 }, 3);
  assert.ok(top.includes("rice"), top.join());
});

test("calendar: Sorriso, Mato Grosso, 15 October, rain-fed, after maize: soybean in the top 3", { skip: !hasCrops }, () => {
  const top = calendarTop("sorriso-oct15", { previous: "maize", irrigated: false, area_ha: 500 }, 3);
  assert.ok(top.includes("soybean"), top.join());
});

// Nakuru's long rains in these normals bring about 350 mm over March-July, below
// maize's ECOCROP minimum (400 mm, optimum 600), so the engine ranks the
// county's lower-water crops first (cabbage, potato, barley, onion). The test
// pins that to the county's real crop mix and keeps lowland tropical crops out.
test("calendar: Nakuru, 25 March (long rains), rain-fed: highland crops, nothing lowland-tropical", { skip: !hasCrops }, () => {
  const top = calendarTop("nakuru-mar25", { previous: "maize", irrigated: false, area_ha: 2 }, 5);
  const highland = ["maize", "common_bean", "potato", "wheat", "barley", "cabbage", "field_pea", "onion", "oats", "mustard_rapeseed"];
  assert.ok(top.filter((c) => highland.includes(c)).length >= 3, top.join());
  assert.ok(!top.some((c) => ["cassava", "sugarcane", "rice", "banana", "turmeric", "ginger"].includes(c)), top.join());
});

// Round-4 review (R4-04). Rosario, Santa Fe (-32.95, -60.65), a 400 ha farm
// after maize, sowing 1 December: the Pampas summer crops are soybean, maize
// and sunflower; chickpea is a winter crop there and potato is irrigated.
test("calendar: Rosario, 1 December, rain-fed, 400 ha, after maize: soybean in the top 3; no chickpea or potato in the top 5", { skip: !hasCrops }, () => {
  assert.ok(calendarTop("rosario-dec01", { previous: "maize", irrigated: false, area_ha: 400 }, 3).includes("soybean"));
  const top5 = calendarTop("rosario-dec01", { previous: "maize", irrigated: false, area_ha: 400 }, 5);
  assert.ok(!top5.some((c) => ["chickpea", "potato"].includes(c)), top5.join());
});

// Kano (12.0, 8.52), 10 June, start of the rains: season means of 26-28 C.
// Lentil and chickpea are cool-season pulses (dry-season or highland crops in
// Nigeria), so they must not rank among the wet-season crops.
test("calendar: Kano, 10 June, rain-fed, after sorghum: lentil and chickpea not in the top 8", { skip: !hasCrops }, () => {
  const top8 = calendarTop("kano-jun10", { previous: "sorghum", irrigated: false, area_ha: 5 }, 8);
  assert.ok(!top8.some((c) => ["lentil", "chickpea"].includes(c)), top8.join());
});

test("large rain-fed farm: potato and vegetables lose LARGE_RAINFED_HORT_POINTS; irrigated, small or field crops do not", () => {
  const inp = { start: START, season: flat(18, 4) };
  const score = (o: Partial<CropRule>, extra: Partial<Parameters<typeof scoreCrop>[1]>) => {
    const r = scoreCrop(crop(o), { ...inp, ...extra });
    assert.ok(r.ok);
    return r.candidate;
  };
  const potato = { id: "potato", category: "root_tuber" as const };
  const onion = { id: "onion", category: "vegetable" as const };
  for (const c of [potato, onion]) {
    const big = score(c, { irrigated: false, area_ha: 400 });
    assert.ok(big.factors.some((f) => f.factor === "large_rainfed"), c.id);
    assert.ok(big.risks.some((r) => /normally irrigated/.test(r)), c.id);
    assert.ok(!score(c, { irrigated: true, area_ha: 400 }).factors.some((f) => f.factor === "large_rainfed"), c.id);
    assert.ok(!score(c, { irrigated: false, area_ha: 200 }).factors.some((f) => f.factor === "large_rainfed"), c.id);
  }
  assert.ok(!score({ id: "soybean", category: "pulse" }, { irrigated: false, area_ha: 400 }).factors.some((f) => f.factor === "large_rainfed"));
  assert.equal(LARGE_RAINFED_HA, 200);
  assert.ok(LARGE_RAINFED_HORT_POINTS <= -10);
});

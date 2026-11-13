// Checks the local rule database (src/data/*.json): counts, uniqueness, numeric invariants,
// cross-references between files, and the enum and URL conventions the stages rely on.

import { test } from "node:test";
import assert from "node:assert/strict";
import { crops, rotations, diseases, markets, cropById } from "../src/data/index.js";

const CATEGORIES = ["cereal", "pulse", "oilseed", "vegetable", "fruit", "root_tuber", "fibre", "forage", "spice", "beverage", "sugar", "cover"];
const TEXTURES = ["light", "medium", "heavy", "organic"];
const LEVELS = ["low", "medium", "high"];
const SHIPPING = ["bulk_dry", "bagged_dry", "reefer", "air_fresh"];
const KINDS = ["fungal", "bacterial", "viral", "oomycete", "pest", "nutrient", "abiotic"];
const FAVOURED_KEYS = ["temp_min_c", "temp_max_c", "humid", "wet_leaves", "dry"];

// The 38 PlantVillage class folders (github.com/spMohanty/PlantVillage-Dataset, raw/color).
const PLANTVILLAGE = [
  "Apple___Apple_scab", "Apple___Black_rot", "Apple___Cedar_apple_rust", "Apple___healthy",
  "Blueberry___healthy", "Cherry_(including_sour)___Powdery_mildew", "Cherry_(including_sour)___healthy",
  "Corn_(maize)___Cercospora_leaf_spot Gray_leaf_spot", "Corn_(maize)___Common_rust_",
  "Corn_(maize)___Northern_Leaf_Blight", "Corn_(maize)___healthy", "Grape___Black_rot",
  "Grape___Esca_(Black_Measles)", "Grape___Leaf_blight_(Isariopsis_Leaf_Spot)", "Grape___healthy",
  "Orange___Haunglongbing_(Citrus_greening)", "Peach___Bacterial_spot", "Peach___healthy",
  "Pepper,_bell___Bacterial_spot", "Pepper,_bell___healthy", "Potato___Early_blight", "Potato___Late_blight",
  "Potato___healthy", "Raspberry___healthy", "Soybean___healthy", "Squash___Powdery_mildew",
  "Strawberry___Leaf_scorch", "Strawberry___healthy", "Tomato___Bacterial_spot", "Tomato___Early_blight",
  "Tomato___Late_blight", "Tomato___Leaf_Mold", "Tomato___Septoria_leaf_spot",
  "Tomato___Spider_mites Two-spotted_spider_mite", "Tomato___Target_Spot",
  "Tomato___Tomato_Yellow_Leaf_Curl_Virus", "Tomato___Tomato_mosaic_virus", "Tomato___healthy",
];

const REQUIRED_CROPS = [
  "wheat", "rice", "maize", "barley", "sorghum", "pearl_millet", "oats", "soybean", "chickpea", "lentil",
  "pigeon_pea", "mung_bean", "groundnut", "common_bean", "cowpea", "field_pea", "mustard_rapeseed", "sunflower",
  "sesame", "cotton", "sugarcane", "potato", "cassava", "sweet_potato", "tomato", "onion", "cabbage",
  "chili_pepper", "okra", "carrot", "garlic", "banana", "mango", "grape", "apple", "orange", "coffee_arabica",
  "tea", "turmeric", "ginger", "alfalfa", "berseem", "sunn_hemp", "vetch", "buckwheat",
];

const isHttp = (s: unknown) => typeof s === "string" && /^https?:\/\/\S+$/.test(s);
const dups = (xs: string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);
const nonEmptyStrings = (xs: unknown) => Array.isArray(xs) && xs.length > 0 && xs.every((x) => typeof x === "string" && x.trim().length > 0);

test("counts are in the expected range", () => {
  assert.ok(crops.length >= 44 && crops.length <= 60, `crops: ${crops.length}`);
  assert.ok(rotations.length >= 22 && rotations.length <= 35, `rotations: ${rotations.length}`);
  assert.ok(diseases.length >= 55 && diseases.length <= 80, `diseases: ${diseases.length}`);
  assert.ok(markets.length >= 18 && markets.length <= 30, `markets: ${markets.length}`);
});

test("ids are unique", () => {
  assert.deepEqual(dups(crops.map((c) => c.id)), []);
  assert.deepEqual(dups(rotations.map((r) => r.id)), []);
  assert.deepEqual(dups(diseases.map((d) => d.id)), []);
  // A country can have two ports (the US has a west and an east coast entry), so key on both.
  assert.deepEqual(dups(markets.map((m) => `${m.country}/${m.port}`)), []);
});

test("every required crop is present", () => {
  for (const id of REQUIRED_CROPS) assert.ok(cropById(id), `missing crop ${id}`);
});

test("crop ranges are ordered: abs_min <= opt_min <= opt_max <= abs_max", () => {
  for (const c of crops) {
    for (const [lo, a, b, hi, label] of [
      [c.temp_abs_min, c.temp_opt_min, c.temp_opt_max, c.temp_abs_max, "temp"],
      [c.rain_abs_min, c.rain_opt_min, c.rain_opt_max, c.rain_abs_max, "rain"],
      [c.ph_abs_min, c.ph_opt_min, c.ph_opt_max, c.ph_abs_max, "ph"],
    ] as [number, number, number, number, string][]) {
      for (const v of [lo, a, b, hi]) assert.ok(Number.isFinite(v), `${c.id} ${label} not a number`);
      assert.ok(lo <= a && a <= b && b <= hi, `${c.id} ${label} out of order: ${lo} ${a} ${b} ${hi}`);
    }
    assert.ok(c.ph_abs_min >= 3 && c.ph_abs_max <= 10, `${c.id} pH outside 3-10`);
    assert.ok(c.rain_abs_min >= 0, `${c.id} negative rainfall`);
    assert.ok(c.temp_abs_min >= -10 && c.temp_abs_max <= 50, `${c.id} temperature outside -10..50 C`);
  }
});

test("crop cycle length, GDD and stages are consistent", () => {
  for (const c of crops) {
    assert.ok(c.cycle_days_min > 0 && c.cycle_days_min <= c.cycle_days_max, `${c.id} cycle days`);
    assert.ok(c.cycle_days_max <= 730, `${c.id} cycle longer than two years`);
    assert.ok(c.gdd_base_c >= 0 && c.gdd_base_c <= 20, `${c.id} gdd base ${c.gdd_base_c}`);
    assert.ok(c.gdd_to_maturity > 0, `${c.id} gdd_to_maturity`);
    // A mean season temperature at the crop's optimum should reach maturity inside the cycle window (loose check).
    const meanOpt = (c.temp_opt_min + c.temp_opt_max) / 2;
    const dailyGdd = Math.max(meanOpt - c.gdd_base_c, 0.5);
    const days = c.gdd_to_maturity / dailyGdd;
    assert.ok(days > 20 && days < 1200, `${c.id} GDD implies ${Math.round(days)} days at optimum temperature`);
    assert.ok(c.stages.length >= 3, `${c.id} needs at least 3 stages`);
    assert.equal(c.stages[0].gdd_fraction, 0, `${c.id} first stage must start at 0`);
    for (let i = 0; i < c.stages.length; i++) {
      const s = c.stages[i];
      assert.ok(s.name.trim() && s.description.trim(), `${c.id} stage ${i} needs a name and description`);
      assert.ok(s.gdd_fraction >= 0 && s.gdd_fraction < 1, `${c.id} stage ${s.name} fraction must be < 1`);
      if (i > 0) assert.ok(s.gdd_fraction > c.stages[i - 1].gdd_fraction, `${c.id} stage fractions must increase`);
    }
    assert.deepEqual(dups(c.stages.map((s) => s.name)), [], `${c.id} duplicate stage names`);
  }
});

test("crop enums, booleans and numbers hold allowed values", () => {
  for (const c of crops) {
    assert.ok(CATEGORIES.includes(c.category), `${c.id} category ${c.category}`);
    assert.ok(SHIPPING.includes(c.shipping), `${c.id} shipping ${c.shipping}`);
    assert.ok(c.soil_textures.length > 0 && c.soil_textures.every((t) => TEXTURES.includes(t)), `${c.id} soil_textures`);
    for (const k of ["drought_tolerance", "waterlogging_tolerance", "ozone_sensitivity"] as const) {
      assert.ok(LEVELS.includes(c[k]), `${c.id} ${k} ${c[k]}`);
    }
    for (const k of ["nitrogen_fixer", "frost_tolerant"] as const) assert.equal(typeof c[k], "boolean", `${c.id} ${k}`);
    assert.ok(c.id.trim() && c.name.trim() && c.scientific.trim() && c.family.trim(), `${c.id} text fields`);
    assert.ok(c.typical_yield_t_ha > 0, `${c.id} yield`);
    assert.ok(Number.isInteger(c.shelf_life_days) && c.shelf_life_days > 0, `${c.id} shelf life`);
    assert.ok(nonEmptyStrings(c.key_pests), `${c.id} key_pests`);
    assert.match(c.hs_code, /^\d{6}$/, `${c.id} hs_code ${c.hs_code}`);
  }
});

test("legumes are marked as nitrogen fixers and only legumes are", () => {
  for (const c of crops) assert.equal(c.nitrogen_fixer, c.family === "Fabaceae", `${c.id} nitrogen_fixer vs family`);
});

test("every crop has an http(s) source, and intercrops resolve", () => {
  for (const c of crops) {
    assert.ok(c.sources.length >= 1 && c.sources.every(isHttp), `${c.id} sources`);
    assert.ok(Array.isArray(c.intercrops) && c.intercrops.length >= 1, `${c.id} needs intercrops`);
    assert.deepEqual(dups(c.intercrops), [], `${c.id} duplicate intercrops`);
    for (const i of c.intercrops) {
      assert.ok(cropById(i), `${c.id} intercrop ${i} does not exist`);
      assert.notEqual(i, c.id, `${c.id} lists itself as an intercrop`);
    }
  }
});

test("rotation rules reference real crops, families and categories", () => {
  const families = new Set(crops.map((c) => c.family));
  for (const r of rotations) {
    assert.ok(r.reason.trim().length >= 30, `${r.id} needs a farmer-readable reason`);
    assert.ok(isHttp(r.source), `${r.id} source`);
    assert.ok(Number.isFinite(r.effect) && r.effect >= -25 && r.effect <= 15 && r.effect !== 0, `${r.id} effect ${r.effect}`);
    for (const side of [r.previous, r.next]) {
      assert.ok(Object.keys(side).length > 0, `${r.id} has an empty matcher`);
      for (const k of Object.keys(side)) assert.ok(["family", "id", "category", "nitrogen_fixer"].includes(k), `${r.id} unknown key ${k}`);
      if (side.id !== undefined) assert.ok(cropById(side.id), `${r.id} references missing crop ${side.id}`);
      if (side.family !== undefined) assert.ok(families.has(side.family), `${r.id} references unknown family ${side.family}`);
      if (side.category !== undefined) assert.ok(CATEGORIES.includes(side.category), `${r.id} bad category ${side.category}`);
      if (side.nitrogen_fixer !== undefined) assert.equal(typeof side.nitrogen_fixer, "boolean");
    }
  }
  // The headline rules from the brief exist with the right sign.
  const byId = new Map(rotations.map((r) => [r.id, r]));
  assert.ok((byId.get("legume_before_cereal")?.effect ?? 0) > 0);
  assert.ok((byId.get("solanaceae_after_solanaceae")?.effect ?? 0) < 0);
  assert.ok((byId.get("brassica_after_brassica")?.effect ?? 0) < 0);
  assert.ok((byId.get("cereal_after_cereal")?.effect ?? 0) < 0);
});

test("disease rules reference real crops and use allowed values", () => {
  for (const d of diseases) {
    assert.ok(cropById(d.crop), `${d.id} references missing crop ${d.crop}`);
    assert.ok(KINDS.includes(d.kind), `${d.id} kind ${d.kind}`);
    assert.ok(LEVELS.includes(d.severity), `${d.id} severity ${d.severity}`);
    assert.ok(d.name.trim() && d.pathogen.trim(), `${d.id} name/pathogen`);
    assert.ok(nonEmptyStrings(d.symptoms), `${d.id} symptoms`);
    assert.ok(d.sources.length >= 1 && d.sources.every(isHttp), `${d.id} sources`);
    assert.ok(Array.isArray(d.classifier_labels) && d.classifier_labels.every((l) => typeof l === "string" && l.length > 0), `${d.id} classifier_labels`);
    assert.ok(d.id.startsWith(`${d.crop}_`), `${d.id} should start with its crop id`);
    const f = d.favoured_by;
    for (const k of Object.keys(f)) assert.ok(FAVOURED_KEYS.includes(k), `${d.id} unknown favoured_by key ${k}`);
    if (f.temp_min_c !== undefined) assert.ok(f.temp_min_c >= -5 && f.temp_min_c <= 45, `${d.id} temp_min_c`);
    if (f.temp_max_c !== undefined) assert.ok(f.temp_max_c >= -5 && f.temp_max_c <= 50, `${d.id} temp_max_c`);
    if (f.temp_min_c !== undefined && f.temp_max_c !== undefined) assert.ok(f.temp_min_c < f.temp_max_c, `${d.id} temp window`);
    for (const k of ["humid", "wet_leaves", "dry"] as const) if (f[k] !== undefined) assert.equal(typeof f[k], "boolean");
    assert.ok(!(f.dry && (f.wet_leaves || f.humid)), `${d.id} cannot favour both dry and wet conditions`);
    const rem = d.remedies;
    assert.ok(Array.isArray(rem.cultural) && rem.cultural.length >= 1, `${d.id} needs a cultural remedy`);
    assert.ok(Array.isArray(rem.biological) && Array.isArray(rem.chemical), `${d.id} remedy arrays`);
    for (const t of [...rem.cultural, ...rem.biological, ...rem.chemical]) assert.ok(typeof t === "string" && t.trim(), `${d.id} empty remedy`);
  }
});

test("chemical remedies name a class, point to the label, and never give dose rates", () => {
  // An amount of product followed by a unit, or a per-area / per-volume rate, counts as a dose rate.
  const amount = /\b\d+(\.\d+)?\s*(kg|g|mg|ml|l|litres?|liters?|oz|lb|lbs|pints?|quarts?|gallons?|ppm|cc)\b/i;
  const rate = /\b\d+(\.\d+)?\s*(\/|per)\s*(ha|hectare|acre|l|litre|liter|100\s*l)\b/i;
  const percentSolution = /\b\d+(\.\d+)?\s*(%|percent)\s*(solution|spray|concentration|wettable|ec|sc|wp)\b/i;
  for (const d of diseases) {
    if (d.remedies.chemical.length > 0) {
      assert.ok(d.remedies.chemical.some((t) => /label/i.test(t) && /pre-harvest/i.test(t)), `${d.id} chemical advice must mention the label and pre-harvest interval`);
    }
    for (const t of [...d.remedies.cultural, ...d.remedies.biological, ...d.remedies.chemical]) {
      assert.ok(!amount.test(t) && !rate.test(t) && !percentSolution.test(t), `${d.id} looks like it gives a dose rate: ${t}`);
    }
  }
});

test("PlantVillage labels are exact and every disease class is mapped", () => {
  const known = new Set(PLANTVILLAGE);
  const mapped = new Set<string>();
  for (const d of diseases) {
    for (const l of d.classifier_labels) {
      if (l.includes("___")) {
        assert.ok(known.has(l), `${d.id} has an unknown PlantVillage label: ${l}`);
        mapped.add(l);
      }
    }
  }
  const diseaseClasses = PLANTVILLAGE.filter((l) => !l.endsWith("___healthy"));
  assert.equal(diseaseClasses.length, 26);
  for (const l of diseaseClasses) assert.ok(mapped.has(l), `PlantVillage class ${l} has no rule`);
  // No label maps to two rules.
  const all = diseases.flatMap((d) => d.classifier_labels.filter((l) => l.includes("___")));
  assert.deepEqual(dups(all), []);
});

test("diseases cover the major crop groups", () => {
  const crop = new Set(diseases.map((d) => d.crop));
  for (const id of ["tomato", "potato", "maize", "wheat", "rice", "apple", "grape", "banana", "coffee_arabica", "cassava", "cotton", "soybean"]) {
    assert.ok(crop.has(id), `no disease rule for ${id}`);
  }
  const kinds = new Set(diseases.map((d) => d.kind));
  for (const k of ["fungal", "bacterial", "viral", "oomycete", "pest", "nutrient"]) assert.ok(kinds.has(k as never), `no ${k} rule`);
});

test("markets have valid codes, imports that resolve, requirements and sources", () => {
  for (const m of markets) {
    assert.match(m.country, /^[A-Z]{2}$/, `${m.name} country`);
    assert.match(m.currency, /^[A-Z]{3}$/, `${m.name} currency`);
    assert.ok(m.name.trim() && m.port.trim(), `${m.country} name/port`);
    assert.ok(m.imports.length >= 3, `${m.country} imports`);
    assert.deepEqual(dups(m.imports), [], `${m.country} duplicate imports`);
    for (const i of m.imports) assert.ok(cropById(i) || CATEGORIES.includes(i), `${m.country} imports unknown crop or category ${i}`);
    assert.ok(nonEmptyStrings(m.requirements) && m.requirements.length >= 2, `${m.country} requirements`);
    assert.ok(m.sources.length >= 1 && m.sources.every(isHttp), `${m.country} sources`);
  }
  const countries = new Set(markets.map((m) => m.country));
  for (const c of ["AE", "SA", "NL", "DE", "GB", "US", "CN", "JP", "KR", "SG", "MY", "VN", "BD", "EG", "TR", "ES", "IT", "ZA", "KE", "ID", "IN", "BR", "MX"]) {
    assert.ok(countries.has(c), `missing market ${c}`);
  }
});

test("every crop is wanted by at least one market or is a cover/forage crop", () => {
  const wanted = new Set(markets.flatMap((m) => m.imports));
  const unsold = crops.filter((c) => !wanted.has(c.id) && !wanted.has(c.category) && c.category !== "cover" && c.category !== "forage");
  assert.deepEqual(unsold.map((c) => c.id), [], "crops no market imports (the sell stage would have nowhere to rank)");
});

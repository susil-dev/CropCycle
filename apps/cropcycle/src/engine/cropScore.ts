// Crop suitability scoring: pure, deterministic functions of the gathered
// conditions and the rule database. No I/O and no model output: text answers
// (pest news, satellite findings, seasonal outlook) only act through the small
// keyword rules in KEYWORD_RULES below.
//
// Model, in order:
//   1. Hard constraints (limiting factors). Any one fails -> the crop is rejected
//      with the reason: perennial orchard/plantation crop, establishment or season
//      mean temperature outside the crop's absolute range, too late to establish
//      before winter, winter-kill (derived hardiness), frost days
//      for a frost-sensitive crop, season rain above the absolute maximum (or below
//      the minimum when the farm is declared rain-fed), or not enough heat to
//      mature within its longest cycle.
//   2. Weighted sum of 0-1 factor scores (WEIGHTS). A factor whose data is
//      missing is dropped and the remaining weights are renormalised.
//   3. Additive points: rotation rules (RotationRule.effect), keyword rules,
//      and the nitrogen-fixer bonus for intermediary crops. Clamped to 0-100.

import type { CropCandidate, CropRule, RotationRule, SoilTexture } from "../types.js";
import type { NormalDay } from "../fallback/weather.js";
import { addDays } from "./season.js";

/** Factor weights (sum 1). Reasons are in docs/decisions/plan.md. */
export const WEIGHTS = {
  temperature: 0.24,
  water: 0.21,
  cycle: 0.11,
  season_use: 0.12,
  frost: 0.08,
  farm_scale: 0.07,
  ph: 0.06,
  texture: 0.06,
  air: 0.03,
  storm: 0.02,
} as const;
export type FactorName = keyof typeof WEIGHTS;

/** Bonus for a nitrogen-fixing intermediary crop when the main crop is a heavy feeder. */
export const N_FIXER_BONUS = 8;
/** Categories treated as heavy nitrogen feeders. */
export const HEAVY_FEEDERS: CropRule["category"][] = ["cereal", "sugar", "fibre"];
/** Expected frost days in the cycle at which a frost-sensitive crop is rejected. */
export const FROST_REJECT_DAYS = 2;
/** Share of the crop's growing degree days that must be reachable within cycle_days_max. */
export const MIN_GDD_RATIO = 0.6;
/** Penalty, in points, when none of a crop's minimum rain falls and irrigation is unknown; scaled by the share missing. */
export const RAIN_DEFICIT_MAX_POINTS = 12;
// ---- winter survival (derived: the rule database has no hardiness field) ----
/** Frost-tolerant cereals and cover crops (winter wheat, barley, rye, vetch): survive a coldest fortnight whose mean daily minimum is down to this. */
export const HARDY_LIMIT_C = -15;
/** Other frost-tolerant crops (berseem, pea, onion, carrot, mustard...) survive light frost only: limit = temp_abs_min - this margin. */
export const TENDER_MARGIN_C = 6;
/** ...and are rejected when the cycle holds more expected frost days than this. */
export const TENDER_MAX_FROST_DAYS = 20;
/** Growth stops (winter starts) when the 15-day mean temperature falls below this. */
export const WINTER_ONSET_MEAN_C = 3;
/** Degree days (base 0 C) a crop needs between sowing and winter onset to establish and harden. */
export const PREWINTER_GDD = 300;
/** Plant-available soil water assumed stored at sowing, added to season rain for the water factor and the rain limits (mm). */
export const STORED_SOIL_WATER_MM = 50;
/** Scores above this are compressed toward (never reaching) 100, so bonuses do not pile several crops up at exactly 100. */
export const SOFT_CAP_FROM = 90;
/** Scores within this many points are reported as equal within the model's precision. */
export const TIE_MARGIN = 1;
/** Score at the edge of the optimal range in `centred`. */
export const OPT_EDGE_SCORE = 0.9;
/** Share of the optimal range, around its middle, that scores a full 1 in `centred`. */
export const OPT_PLATEAU_SHARE = 0.6;
/** Weight of the worst 30-day spell in the temperature fit (the rest is the daily mean fit). */
export const WORST_MONTH_WEIGHT = 0.25;
/** A cycle shorter than cycle_days_max needs proportionally less water, but never less than this share of the ranges. */
export const MIN_WATER_SCALE = 0.5;
/** Days at the start of a cycle (establishment) left out of the worst-30-day-spell test; the establishment rule judges them. */
export const ESTABLISH_SKIP_DAYS = 30;
/** Mean season rain (mm/day) above which crops that tolerate waterlogging poorly start losing water score; full effect at +6. */
export const WET_RATE_MM_PER_DAY = 5;
/** Hand-harvested, labour-heavy categories; on large farms they score lower in farm_scale. */
export const HORTICULTURE_CATEGORIES: CropRule["category"][] = ["vegetable", "spice"];
/** farm_scale: 1 up to SMALL_FARM_HA, falling linearly to 0.4 at LARGE_FARM_HA and above, for horticultural crops. */
export const SMALL_FARM_HA = 5;
export const LARGE_FARM_HA = 50;
/**
 * Rain-fed farms larger than this (ha): potato and horticultural crops are
 * marked down by LARGE_RAINFED_HORT_POINTS. At field scale they are grown
 * under irrigation, because yield and tuber or bulb quality do not survive a
 * dry spell and the crop is too costly to risk on rain alone; a 400 ha rain-fed
 * Pampas farm plants soybean, maize or sunflower, not potato or onion
 * (round-4 review, R4-04; docs/decisions/plan.md).
 */
export const LARGE_RAINFED_HA = 200;
/** Points taken off potato and horticultural crops on a rain-fed farm over LARGE_RAINFED_HA. Strong enough to move them below field crops that fit the season. */
export const LARGE_RAINFED_HORT_POINTS = -15;
/** Crops outside HORTICULTURE_CATEGORIES that the large rain-fed rule also covers. */
export const LARGE_RAINFED_EXTRA_CROPS = ["potato"];
/** A frost-free window ends when the 15-day mean frost probability reaches this (the first autumn frost in about 1 year in 3). */
export const FROST_WINDOW_PROB = 0.3;
/** ...or when the 15-day mean temperature falls below this (the usual thermal growing-season limit; reanalysis minimums under-count field frost). */
export const SEASON_END_MEAN_C = 10;
/** In a season bounded by frost, a crop that needs less than this share of the window's heat (degree days) leaves season unused. */
export const SEASON_USE_SHARE = 0.8;
/** Categories offered as main crops only when the farm asks for fodder; otherwise only as intermediary crops. */
export const FODDER_CATEGORIES: CropRule["category"][] = ["forage"];
/** Orchard and plantation crops: a multi-year planting decision, not ranked by a seasonal plan. */
export const PERENNIAL_CATEGORIES: CropRule["category"][] = ["fruit", "beverage"];
/** Days averaged for the establishment (germination) temperature check. */
export const ESTABLISH_DAYS = 14;

export interface ScoreInputs {
  /** Season start (sowing date), ISO date. */
  start: string;
  /** Day-by-day climatology from `start` (index 0 = start). Absent: temperature, water, frost, cycle all drop out. */
  season?: NormalDay[];
  /** Days after `start` at which this crop would be sown (intermediary catch crops, window search). */
  offsetDays?: number;
  soil?: { ph: number; texture: SoilTexture };
  air?: { aqi?: number | null; ozone_ugm3?: number | null };
  storm?: { risk_score: number; risk_level: string; days?: { date: string; level: string }[] };
  forecast?: { temp_min_c?: number | null; daily?: { date: string; temp_min_c: number | null }[] };
  /** true = irrigated, false = declared rain-fed, undefined = not known. */
  irrigated?: boolean;
  /** Farm area, for the farm_scale factor. */
  area_ha?: number;
  previous?: CropRule;
  rotations?: RotationRule[];
  /** Trusted text answers, with the ledger ask id they came from. */
  text?: Partial<Record<TextSource, { text: string; ask_id: number }>>;
}

export type Factor = CropCandidate["factors"][number];

export type ScoreResult =
  | { ok: true; candidate: CropCandidate; cycle_days: number; truncated: boolean }
  | { ok: false; crop: string; why: string };

// ---------- small pure helpers ----------

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** 1 inside [optMin, optMax], linear down to 0 at absMin / absMax, 0 outside. */
export function trapezoid(x: number, absMin: number, optMin: number, optMax: number, absMax: number): number {
  if (x < absMin || x > absMax) return 0;
  if (x >= optMin && x <= optMax) return 1;
  if (x < optMin) return optMin === absMin ? 1 : clamp01((x - absMin) / (optMin - absMin));
  return absMax === optMax ? 1 : clamp01((absMax - x) / (absMax - optMax));
}

/**
 * Like trapezoid, with a broad top: 1 across the middle OPT_PLATEAU_SHARE of
 * the optimal range, falling to OPT_EDGE_SCORE at its edges, then linear to 0
 * at the absolute limits. Used for temperature and rain so that crops merely
 * "inside the range" do not all saturate at 1, without letting the position of
 * a range's midpoint decide the ranking.
 */
export function centred(x: number, absMin: number, optMin: number, optMax: number, absMax: number): number {
  if (x < absMin || x > absMax) return 0;
  if (x >= optMin && x <= optMax) {
    const half = (optMax - optMin) / 2;
    if (half <= 0) return 1;
    const off = Math.abs(x - (optMin + optMax) / 2) / half; // 0 at the middle, 1 at an edge
    return off <= OPT_PLATEAU_SHARE ? 1 : 1 - (1 - OPT_EDGE_SCORE) * ((off - OPT_PLATEAU_SHARE) / (1 - OPT_PLATEAU_SHARE));
  }
  return OPT_EDGE_SCORE * trapezoid(x, absMin, optMin, optMax, absMax);
}

/**
 * The crop's rain ranges for a cycle of `days`. The rule database holds
 * ECOCROP ranges for the crop's full season; a cycle that ends sooner (a
 * shorter cycle here than cycle_days_max) transpires for fewer days and needs
 * proportionally less, down to MIN_WATER_SCALE of the ranges.
 */
export function waterNeed(crop: CropRule, days: number) {
  const k = Math.max(MIN_WATER_SCALE, Math.min(1, days / Math.max(1, crop.cycle_days_max)));
  const r = (x: number) => Math.round(x * k);
  return { k, absMin: r(crop.rain_abs_min), optMin: r(crop.rain_opt_min), optMax: r(crop.rain_opt_max), absMax: r(crop.rain_abs_max) };
}

export type Hardiness = { cls: "hardy" | "tender" | "sensitive"; limit_c: number; why: string };

/** Winter hardiness derived from frost_tolerant, category and temp_abs_min (see docs/decisions/plan.md). */
export function winterHardiness(c: CropRule): Hardiness {
  if (!c.frost_tolerant) return { cls: "sensitive", limit_c: 0, why: "frost-sensitive" };
  if (c.category === "cereal" || c.category === "cover") return { cls: "hardy", limit_c: HARDY_LIMIT_C, why: `a frost-tolerant ${c.category}, treated as winter-hardy to a ${HARDY_LIMIT_C} C coldest-fortnight minimum` };
  const limit = c.temp_abs_min - TENDER_MARGIN_C;
  return { cls: "tender", limit_c: limit, why: `frost-tolerant but not winter-hardy (${c.category}): survives a coldest-fortnight minimum down to ${limit} C (its absolute minimum ${c.temp_abs_min} C less ${TENDER_MARGIN_C} C)` };
}

/** First day index (from 0) whose 15-day centred mean temperature is below WINTER_ONSET_MEAN_C, and the base-0 degree days before it. */
export function winterOnset(slice: NormalDay[]): { day: number; gdd0: number } | undefined {
  let g = 0;
  for (let i = 0; i < slice.length; i++) {
    const w = slice.slice(Math.max(0, i - 7), i + 8);
    const t = w.reduce((a, d) => a + d.t_mean_c, 0) / w.length;
    if (t < WINTER_ONSET_MEAN_C) return { day: i, gdd0: Math.round(g) };
    g += Math.max(0, slice[i].t_mean_c);
  }
  return undefined;
}

/** Weighted mean of the factors that are present, as 0-100. Missing factors renormalise the rest. */
export function weightedScore(factors: { score: number; weight: number }[]): number {
  const w = factors.reduce((s, f) => s + f.weight, 0);
  if (w <= 0) return 0;
  return (100 * factors.reduce((s, f) => s + f.score * f.weight, 0)) / w;
}

/** Re-states each present factor's weight as its share after renormalisation. */
function renormalise(factors: Factor[]): Factor[] {
  const w = factors.filter((f) => f.weight > 0).reduce((s, f) => s + f.weight, 0);
  return factors.map((f) => (f.weight > 0 && w > 0 ? { ...f, weight: r2(f.weight / w) } : f));
}

const TEXTURE_ORDER: SoilTexture[] = ["light", "medium", "heavy"];

/** 1 if listed, 0.5 one class away (light<->medium<->heavy), 0.1 two away; organic soils 0.4 unless listed. */
export function textureScore(soil: SoilTexture, wanted: SoilTexture[]): number {
  if (!wanted.length || wanted.includes(soil)) return 1;
  if (soil === "organic") return 0.4;
  const i = TEXTURE_ORDER.indexOf(soil);
  const gap = Math.min(...wanted.filter((t) => t !== "organic").map((t) => Math.abs(TEXTURE_ORDER.indexOf(t) - i)));
  return gap === 1 ? 0.5 : 0.1;
}

/** Growing degree days per day for a mean temperature. */
const gdd = (t: number, base: number) => Math.max(0, t - base);

/**
 * Cycle length at this place: days until the crop's GDD total is reached,
 * clamped to [cycle_days_min, cycle_days_max]. (Round 1 floored it at the
 * midpoint of the range; that made fast crops such as lentil and berseem
 * collect half a year of rain, so it was removed and waterNeed() scales the
 * rain ranges to the cycle instead.)
 * `ratio` is the share of GDD reached by the end of the cycle (1 = matures in time).
 */
export function cycleAt(crop: CropRule, season: NormalDay[], offset = 0): { days: number; gdd: number; ratio: number; truncated: boolean } {
  const need = crop.gdd_to_maturity > 0 ? crop.gdd_to_maturity : 0;
  let sum = 0;
  let days = crop.cycle_days_max;
  let reached = false;
  const end = Math.min(season.length, offset + crop.cycle_days_max);
  for (let i = offset; i < end; i++) {
    sum += gdd(season[i].t_mean_c, crop.gdd_base_c);
    const n = i - offset + 1;
    if (need && !reached && sum >= need) {
      days = n;
      reached = true;
      if (n >= crop.cycle_days_min) break;
    }
  }
  if (!need) days = Math.round((crop.cycle_days_min + crop.cycle_days_max) / 2);
  days = Math.max(crop.cycle_days_min, Math.min(crop.cycle_days_max, days));
  const truncated = offset + days > season.length;
  // GDD over the chosen cycle (recomputed so it matches `days` exactly).
  let total = 0;
  for (let i = offset; i < Math.min(season.length, offset + days); i++) total += gdd(season[i].t_mean_c, crop.gdd_base_c);
  return { days, gdd: Math.round(total), ratio: need ? total / need : 1, truncated };
}

/** Sum over a slice of the season profile. */
function seasonStats(season: NormalDay[], from: number, days: number) {
  const s = season.slice(from, from + days);
  const n = Math.max(1, s.length);
  return {
    n: s.length,
    mean: s.reduce((a, d) => a + d.t_mean_c, 0) / n,
    rain: s.reduce((a, d) => a + d.precip_mm, 0),
    frost: s.reduce((a, d) => a + d.frost_prob, 0),
    slice: s,
  };
}

/** Coldest and warmest 30-day running mean temperature in a slice (whole slice if shorter). */
export function monthExtremes(slice: NormalDay[]): { lo: number; hi: number } {
  const n = Math.min(30, slice.length);
  if (!n) return { lo: NaN, hi: NaN };
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i + n <= slice.length; i++) {
    const m = slice.slice(i, i + n).reduce((a, d) => a + d.t_mean_c, 0) / n;
    lo = Math.min(lo, m);
    hi = Math.max(hi, m);
  }
  return { lo, hi };
}

/**
 * Days from `offset` until autumn frost ends the season: the first day after
 * the first 30 whose 15-day mean frost probability reaches FROST_WINDOW_PROB or
 * whose 15-day mean temperature falls below SEASON_END_MEAN_C. Undefined when
 * that never happens within a year (no frost-bounded season).
 */
export function frostFreeWindow(season: NormalDay[], offset = 0): number | undefined {
  const end = Math.min(season.length, offset + 365);
  for (let i = offset + 30; i < end; i++) {
    const w = season.slice(Math.max(offset, i - 7), i + 8);
    if (w.reduce((a, d) => a + d.frost_prob, 0) / w.length >= FROST_WINDOW_PROB) return i - offset;
    if (w.reduce((a, d) => a + d.t_mean_c, 0) / w.length < SEASON_END_MEAN_C) return i - offset;
  }
  return undefined;
}

/** Lowest 15-day running mean of the daily minimum temperature. */
export function coldestFortnightMin(slice: NormalDay[]): number {
  let min = Infinity;
  for (let i = 0; i + 15 <= Math.max(15, slice.length); i++) {
    const w = slice.slice(i, i + 15);
    if (!w.length) break;
    min = Math.min(min, w.reduce((a, d) => a + d.t_min_c, 0) / w.length);
  }
  return min;
}

/** Share of cycle days whose 15-day centred mean temperature is inside the crop's absolute range. Frost-tolerant crops count cold (dormant) days as half. */
export function inRangeShare(crop: CropRule, slice: NormalDay[]): number {
  if (!slice.length) return 0;
  let ok = 0;
  for (let i = 0; i < slice.length; i++) {
    const w = slice.slice(Math.max(0, i - 7), i + 8);
    const t = w.reduce((a, d) => a + d.t_mean_c, 0) / w.length;
    if (t >= crop.temp_abs_min && t <= crop.temp_abs_max) ok += 1;
    else if (t < crop.temp_abs_min && crop.frost_tolerant) ok += 0.5;
  }
  return ok / slice.length;
}

// ---------- rotation ----------

/** Limits on the summed effect of all rotation rules that match one crop. */
export const ROTATION_MIN_POINTS = -30;
export const ROTATION_MAX_POINTS = 20;


type Side = RotationRule["previous"];
function sideMatches(side: Side, c: CropRule): boolean {
  const keys = Object.keys(side) as (keyof Side)[];
  if (!keys.length) return false;
  return keys.every((k) => side[k] === undefined || (c as any)[k] === side[k]);
}

/** Rotation rules that apply to `next` following `previous`. Same crop again with no rule gets a default -5. */
export function rotationEffects(previous: CropRule | undefined, next: CropRule, rules: RotationRule[]): { points: number; why: string }[] {
  if (!previous) return [];
  const hits = rules.filter((r) => sideMatches(r.previous, previous) && sideMatches(r.next, next)).map((r) => ({ points: r.effect, why: `${r.reason} (rule ${r.id})` }));
  if (!hits.length && previous.id === next.id) hits.push({ points: -5, why: `Same crop as last season: pest and disease carry-over (default rule, no rotation rule matched)` });
  return hits;
}

// ---------- keyword rules (the only way text answers affect a score) ----------

export type TextSource = "pest" | "satellite" | "outlook";

export interface KeywordRule {
  id: string;
  source: TextSource;
  /** Terms to look for; each matches as a word prefix, case-insensitive ("locust" matches "locusts"). */
  terms: (crop: CropRule) => string[];
  applies: (crop: CropRule) => boolean;
  points: (crop: CropRule) => number;
  /** Plain-language risk; {term} is replaced by the matched term. */
  risk: string;
}

/** Multi-word pest names also match on their last word when it is 6+ letters ("fall armyworm" -> "armyworm"). */
function pestTerms(c: CropRule): string[] {
  const out = new Set<string>();
  for (const p of c.key_pests ?? []) {
    out.add(p.toLowerCase());
    const last = p.toLowerCase().split(/\s+/).pop()!;
    if (last.length >= 6 && last !== p.toLowerCase()) out.add(last);
  }
  return [...out];
}

export const KEYWORD_RULES: KeywordRule[] = [
  { id: "pest_named", source: "pest", terms: pestTerms, applies: () => true, points: () => -8, risk: "Regional pest news mentions {term}, a key pest of this crop" },
  { id: "locusts", source: "pest", terms: () => ["locust"], applies: () => true, points: (c) => (["cereal", "forage"].includes(c.category) ? -5 : -3), risk: "Regional pest news mentions locusts" },
  {
    id: "waterlogging_seen",
    source: "satellite",
    terms: () => ["waterlog", "flood", "standing water", "inundat", "ponding", "saturated soil"],
    applies: (c) => c.waterlogging_tolerance !== "high",
    points: (c) => (c.waterlogging_tolerance === "low" ? -6 : -2),
    risk: "Satellite findings mention {term}; this crop tolerates waterlogging poorly",
  },
  {
    id: "dryness_seen",
    source: "satellite",
    terms: () => ["drought", "water stress", "moisture stress", "dry soil", "parched"],
    applies: (c) => c.drought_tolerance === "low",
    points: () => -4,
    risk: "Satellite findings mention {term}; this crop has low drought tolerance",
  },
  {
    id: "dry_outlook",
    source: "outlook",
    terms: () => ["el niño", "el nino", "below-normal rain", "below normal rain", "below-average rain", "below average rain", "deficient", "drought"],
    applies: (c) => c.drought_tolerance === "low",
    points: () => -4,
    risk: "Seasonal outlook mentions {term} (drier season); this crop has low drought tolerance",
  },
  {
    id: "wet_outlook",
    source: "outlook",
    terms: () => ["la niña", "la nina", "above-normal rain", "above normal rain", "above-average rain", "above average rain", "excess rain"],
    applies: (c) => c.waterlogging_tolerance === "low",
    points: () => -3,
    risk: "Seasonal outlook mentions {term} (wetter season); this crop tolerates waterlogging poorly",
  },
];

/** A sentence with one of these words is treated as a negation and ignored ("no locust reports"). */
const NEGATION = /\b(no|not|none|nor|neither|without|absence|absent|unlikely|free of|ruled out)\b/i;

export function sentences(text: string): string[] {
  return text.split(/(?<=[.!?;])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface KeywordHit {
  rule: string;
  source: TextSource;
  term: string;
  sentence: string;
  points: number;
  risk: string;
  ask_id: number;
}

/** Applies KEYWORD_RULES to one crop. At most one hit per rule. */
export function keywordHits(crop: CropRule, text: ScoreInputs["text"]): KeywordHit[] {
  const hits: KeywordHit[] = [];
  if (!text) return hits;
  for (const rule of KEYWORD_RULES) {
    const src = text[rule.source];
    if (!src?.text || !rule.applies(crop)) continue;
    let found: KeywordHit | undefined;
    for (const s of sentences(src.text)) {
      if (NEGATION.test(s)) continue;
      for (const term of rule.terms(crop)) {
        if (new RegExp(`(^|[^\\p{L}])${escapeRe(term)}`, "iu").test(s)) {
          found = { rule: rule.id, source: rule.source, term, sentence: s.length > 220 ? s.slice(0, 217) + "..." : s, points: rule.points(crop), risk: rule.risk.replace("{term}", term), ask_id: src.ask_id };
          break;
        }
      }
      if (found) break;
    }
    if (found) hits.push(found);
  }
  return hits;
}

// ---------- sowing window ----------

const STORMY = new Set(["HIGH", "SEVERE"]);

/**
 * Sowing window: from the first forecast day that starts 3 days clear of a
 * HIGH/SEVERE storm day and of frost (min <= 0 C for frost-sensitive crops,
 * <= -5 C for frost-tolerant ones), for 14 days. Without daily detail, a
 * window-level HIGH/SEVERE storm or frost pushes sowing past the forecast.
 */
export function sowWindow(crop: CropRule, inp: Pick<ScoreInputs, "start" | "storm" | "forecast" | "offsetDays">, cycleDays: number): { from: string; to: string; harvest_from: string; harvest_to: string; delay_reason?: string } {
  const base = addDays(inp.start, inp.offsetDays ?? 0);
  const frostLimit = crop.frost_tolerant ? -5 : 0;
  let delay = 0;
  let reason: string | undefined;
  if (!inp.offsetDays) {
    const daily = (inp.forecast?.daily ?? []).filter((d) => d.date >= base);
    const stormDays = new Map((inp.storm?.days ?? []).map((d) => [d.date, d.level]));
    if (daily.length) {
      const bad = daily.map((d) => {
        if (STORMY.has(stormDays.get(d.date) ?? "")) return `${stormDays.get(d.date)} storm risk on ${d.date}`;
        if (d.temp_min_c != null && d.temp_min_c <= frostLimit) return `frost (${d.temp_min_c} C) forecast on ${d.date}`;
        return undefined;
      });
      let i = 0;
      while (i < daily.length && bad.slice(i, i + 3).some(Boolean)) i++;
      if (i > 0) {
        delay = daysBetweenSafe(base, daily[Math.min(i, daily.length - 1)].date) + (i >= daily.length ? 1 : 0);
        reason = `Sowing delayed: ${bad.filter(Boolean).slice(0, 2).join("; ")}${i >= daily.length ? "; re-check the forecast before sowing" : ""}`;
      }
    } else if ((inp.storm && STORMY.has(inp.storm.risk_level)) || (inp.forecast?.temp_min_c != null && inp.forecast.temp_min_c <= frostLimit)) {
      delay = 10;
      reason = `Sowing delayed past the 10-day forecast: ${inp.storm && STORMY.has(inp.storm.risk_level) ? `${inp.storm.risk_level} storm risk` : `frost (${inp.forecast!.temp_min_c} C)`} in the window`;
    }
  }
  const from = addDays(base, Math.max(0, delay));
  const to = addDays(from, 14);
  return { from, to, harvest_from: addDays(from, cycleDays), harvest_to: addDays(to, cycleDays), delay_reason: reason };
}

function daysBetweenSafe(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400_000);
}

// ---------- the scorer ----------

export function scoreCrop(crop: CropRule, inp: ScoreInputs, role: CropCandidate["role"] = "main"): ScoreResult {
  const factors: Factor[] = [];
  const risks: string[] = [];
  const offset = inp.offsetDays ?? 0;
  const reject = (why: string): ScoreResult => ({ ok: false, crop: crop.id, why });

  let cycleDays = Math.round((crop.cycle_days_min + crop.cycle_days_max) / 2);
  let truncated = false;
  let deficitPoints = 0;

  if (PERENNIAL_CATEGORIES.includes(crop.category))
    return reject(`Perennial ${crop.category} crop (orchard or plantation): a multi-year planting decision, not ranked by this seasonal plan`);

  if (inp.season?.length) {
    const cyc = cycleAt(crop, inp.season, offset);
    cycleDays = cyc.days;
    truncated = cyc.truncated;
    const st = seasonStats(inp.season, offset, cycleDays);
    const est = seasonStats(inp.season, offset, ESTABLISH_DAYS);
    // R = season rain plus water assumed stored in the soil at sowing (see STORED_SOIL_WATER_MM).
    const T = r1(st.mean), R = Math.round(st.rain + STORED_SOIL_WATER_MM), F = r1(st.frost), Te = r1(est.mean);
    const wn = waterNeed(crop, cycleDays);
    const scaled = wn.k < 1 ? ` (the crop's ranges scaled to ${Math.round(wn.k * 100)}% for a ${cycleDays}-day cycle)` : "";
    const rangeT = `${crop.temp_abs_min}-${crop.temp_abs_max} C`;

    // Hard constraints (limiting factors)
    if (Te < crop.temp_abs_min) return reject(`Too cold to establish now: the first ${ESTABLISH_DAYS} days average ${Te} C, below the crop's absolute minimum ${crop.temp_abs_min} C`);
    if (Te > crop.temp_abs_max) return reject(`Too hot to establish now: the first ${ESTABLISH_DAYS} days average ${Te} C, above the crop's absolute maximum ${crop.temp_abs_max} C`);
    // Frost-tolerant crops are dormant on days whose mean is below WINTER_ONSET_MEAN_C:
    // those days are judged by the winter-survival rules, not by the temperature fit.
    const growing = crop.frost_tolerant ? st.slice.filter((d) => d.t_mean_c >= WINTER_ONSET_MEAN_C) : st.slice;
    const dormant = st.slice.length - growing.length;
    const Tg = growing.length ? r1(growing.reduce((a, d) => a + d.t_mean_c, 0) / growing.length) : T;
    if (Tg < crop.temp_abs_min || Tg > crop.temp_abs_max)
      return reject(`Season mean ${Tg} C over ${dormant ? `the ${growing.length} growing days of ` : ""}a ${cycleDays}-day cycle is outside the crop's absolute range ${rangeT}`);
    // Winter survival
    const coldest = coldestFortnightMin(st.slice);
    const hard = winterHardiness(crop);
    if (coldest < 0) {
      const onset = winterOnset(st.slice);
      if (onset && onset.gdd0 < PREWINTER_GDD)
        return reject(`Too late to establish before winter: only ${onset.gdd0} degree days (base 0 C) before growth stops around ${addDays(inp.start, offset + onset.day)}, and a crop sown before winter needs about ${PREWINTER_GDD} to establish and harden`);
    }
    if (crop.frost_tolerant && coldest < hard.limit_c)
      return reject(`Winter-kill: the coldest fortnight in its ${cycleDays}-day cycle averages a minimum of ${r1(coldest)} C; ${crop.name} is ${hard.why}`);
    if (hard.cls === "tender" && F > TENDER_MAX_FROST_DAYS)
      return reject(`Too much frost: about ${F} frost days in its ${cycleDays}-day cycle; ${crop.name} is ${hard.why}`);
    if (!crop.frost_tolerant && F >= FROST_REJECT_DAYS) return reject(`Frost-sensitive, and the season normals give about ${F} frost days in its ${cycleDays}-day cycle`);
    if (R > wn.absMax) return reject(`Water ${R} mm (season rain + ${STORED_SOIL_WATER_MM} mm stored) over ${cycleDays} days is above the crop's absolute maximum ${wn.absMax} mm (waterlogging)`);
    if (R < wn.absMin && inp.irrigated === false) return reject(`Rain-fed farm, and water ${R} mm (season rain + ${STORED_SOIL_WATER_MM} mm stored) is below the crop's absolute minimum ${wn.absMin} mm`);
    if (crop.gdd_to_maturity > 0 && cyc.ratio < MIN_GDD_RATIO && !truncated)
      return reject(`Would not mature: only ${cyc.gdd} of ${crop.gdd_to_maturity} growing degree days (base ${crop.gdd_base_c} C) within its longest cycle of ${crop.cycle_days_max} days`);

    // Temperature: the mean of the daily trapezoid scores, so a cycle that swings
    // between a cold and a hot spell scores lower than one that stays optimal.
    // Half of it is the worst 30-day spell (ECOCROP's limiting-month idea), so a
    // crop that sits through a month near its limit is marked down even if the
    // rest of the cycle is ideal.
    const trap = (t: number) => centred(t, crop.temp_abs_min, crop.temp_opt_min, crop.temp_opt_max, crop.temp_abs_max);
    const tSlice = growing.length >= 30 ? growing : st.slice;
    const daysScores = tSlice.map((d) => trap(d.t_mean_c));
    const meanDaily = daysScores.reduce((a, b) => a + b, 0) / Math.max(1, daysScores.length);
    // The establishment month is left out of the worst-spell test: summer crops are
    // sown into cool soil on purpose, and the establishment rule already checks it.
    const ext = monthExtremes(tSlice.length > ESTABLISH_SKIP_DAYS + 30 ? tSlice.slice(ESTABLISH_SKIP_DAYS) : tSlice);
    const worst = { t: trap(ext.lo) <= trap(ext.hi) ? ext.lo : ext.hi };
    const worstS = Math.min(trap(ext.lo), trap(ext.hi));
    const tS = (1 - WORST_MONTH_WEIGHT) * meanDaily + WORST_MONTH_WEIGHT * worstS;
    const optShare = Math.round((100 * tSlice.filter((d) => d.t_mean_c >= crop.temp_opt_min && d.t_mean_c <= crop.temp_opt_max).length) / Math.max(1, tSlice.length));
    factors.push({
      factor: "temperature",
      score: r2(tS),
      weight: WEIGHTS.temperature,
      why: `Season mean ${Tg} C (optimal ${crop.temp_opt_min}-${crop.temp_opt_max} C); ${optShare}% of the ${tSlice.length} ${tSlice !== st.slice && dormant > 0 ? `growing days (${dormant} dormant winter days left out)` : "days"} are inside the optimal range; worst 30-day spell averages ${r1(worst.t)} C`,
    });

    // Water
    if (R < wn.absMin && inp.irrigated === true) {
      factors.push({ factor: "water", score: 1, weight: WEIGHTS.water, why: `Water ${R} mm (season rain + ${STORED_SOIL_WATER_MM} mm stored) is below the crop's minimum ${wn.absMin} mm, but the farm is irrigated` });
    } else {
      // A crop that tolerates waterlogging well (paddy rice) is not marked down for rain above its optimum;
      // one that tolerates it poorly loses score when the season is very wet on average (WET_RATE_MM_PER_DAY).
      const surplusOk = crop.waterlogging_tolerance === "high" && R > wn.optMax;
      const base0 = inp.irrigated === true && R < wn.optMin ? 1 : surplusOk ? 1 : centred(R, wn.absMin, wn.optMin, wn.optMax, wn.absMax);
      const rate = st.rain / Math.max(1, cycleDays);
      const wetEx = clamp01((rate - WET_RATE_MM_PER_DAY) / 6) * (crop.waterlogging_tolerance === "low" ? 0.6 : crop.waterlogging_tolerance === "medium" ? 0.3 : 0);
      const wS = base0 * (1 - wetEx);
      if (wetEx > 0) risks.push(`Very wet season (${r1(rate)} mm a day on average) for a crop with ${crop.waterlogging_tolerance} waterlogging tolerance`);
      let why: string;
      if (R < wn.absMin) {
        why = `Water ${R} mm (season rain + ${STORED_SOIL_WATER_MM} mm stored) is below the crop's absolute minimum ${wn.absMin} mm: only possible with irrigation (irrigation not known, scored as rain-fed)`;
        risks.push(`Needs irrigation: expected water ${R} mm vs at least ${wn.absMin} mm needed`);
        // Below the minimum the water score is already 0; this ranks crops by how much of their minimum is missing.
        deficitPoints = -Math.round(RAIN_DEFICIT_MAX_POINTS * clamp01((wn.absMin - R) / wn.absMin) * 10) / 10;
      } else if (R >= wn.optMin && R <= wn.optMax) why = `Water ${R} mm (season rain + ${STORED_SOIL_WATER_MM} mm stored) is inside the optimal ${wn.optMin}-${wn.optMax} mm${inp.irrigated ? " (or topped up by irrigation)" : ""}`;
      else if (R < wn.optMin) {
        why = `Water ${R} mm (season rain + ${STORED_SOIL_WATER_MM} mm stored) is below the optimal ${wn.optMin}-${wn.optMax} mm`;
        if (inp.irrigated !== true) risks.push(`Water may be short: expected water ${R} mm vs ${wn.optMin} mm optimal; plan supplementary irrigation`);
      } else {
        why = `Water ${R} mm (season rain + ${STORED_SOIL_WATER_MM} mm stored) is above the optimal ${wn.optMin}-${wn.optMax} mm`;
        if (crop.waterlogging_tolerance === "low") risks.push(`Wet season for this crop (${R} mm); ensure drainage`);
      }
      if (surplusOk) why = `Water ${R} mm is above the optimal ${wn.optMin}-${wn.optMax} mm, which this flood-tolerant crop uses (high waterlogging tolerance)`;
      if (wetEx > 0) why += `; ${r1(rate)} mm a day on average, so waterlogging lowers the score by ${Math.round(wetEx * 100)}%`;
      factors.push({ factor: "water", score: r2(wS), weight: WEIGHTS.water, why: why + scaled });
    }

    // Cycle fit: heat to mature in time, and temperatures staying in range through the cycle
    const share = inRangeShare(crop, st.slice);
    const cS = (clamp01(cyc.ratio) + share) / 2;
    factors.push({
      factor: "cycle",
      score: r2(cS),
      weight: WEIGHTS.cycle,
      why: `${cyc.gdd} of ${crop.gdd_to_maturity} growing degree days reached in ${cycleDays} days; ${Math.round(share * 100)}% of those days stay inside ${rangeT}${truncated ? " (season profile shorter than the cycle)" : ""}`,
    });
    if (cyc.ratio < 1) risks.push(`May mature late: ${Math.round(clamp01(cyc.ratio) * 100)}% of the heat it needs by day ${cycleDays}`);

    // Season use: where frost or cold ends the growing season, one main crop a
    // year is grown, and a crop that needs only part of the window's heat
    // (degree days above its own base) leaves season, and so yield, unused.
    // This is the reasoning behind full-season cultivars. Not scored where the
    // window is not bounded within a year.
    const fw = frostFreeWindow(inp.season, offset);
    if (fw !== undefined && !(crop.frost_tolerant && cycleDays > fw) && crop.gdd_to_maturity > 0) {
      let avail = 0;
      for (let i = offset; i < Math.min(inp.season.length, offset + fw); i++) avail += gdd(inp.season[i].t_mean_c, crop.gdd_base_c);
      const use = avail > 0 ? crop.gdd_to_maturity / avail : 1;
      const uS = clamp01(use / SEASON_USE_SHARE);
      factors.push({ factor: "season_use", score: r2(uS), weight: WEIGHTS.season_use, why: `The growing season from sowing is about ${fw} days with ${Math.round(avail)} degree days above ${crop.gdd_base_c} C; the crop needs ${crop.gdd_to_maturity} (${Math.round(use * 100)}%)` });
    }

    // Frost
    let fS: number;
    let fWhy: string;
    if (hard.cls === "hardy") {
      // Its winter already passed the winter-kill and pre-winter rules; frost while dormant is expected.
      fS = 1;
      fWhy = `Winter-hardy (${hard.why}); about ${F} frost days expected in the cycle, mostly while dormant`;
    } else if (crop.frost_tolerant) {
      fS = F <= 20 ? 1 : Math.max(0.3, 1 - ((F - 20) / 80) * 0.7);
      fWhy = `Frost-tolerant; about ${F} frost days expected in the cycle${F > 20 ? " (long freeze lowers the score)" : ""}`;
    } else {
      fS = clamp01(1 - F / FROST_REJECT_DAYS);
      fWhy = F === 0 ? `Frost-sensitive; no frost days in the season normals` : `Frost-sensitive; about ${F} frost days expected in the cycle`;
      if (F > 0) risks.push(`Some frost risk (${F} expected frost days)`);
    }
    factors.push({ factor: "frost", score: r2(fS), weight: WEIGHTS.frost, why: fWhy });
  }

  // Farm scale: vegetables and spices are hand-harvested, labour- and market-heavy;
  // on a large farm the realistic main crops are field crops.
  if (inp.area_ha != null && inp.area_ha > 0) {
    const hort = HORTICULTURE_CATEGORIES.includes(crop.category);
    const xs = hort ? 1 - 0.6 * clamp01((inp.area_ha - SMALL_FARM_HA) / (LARGE_FARM_HA - SMALL_FARM_HA)) : 1;
    factors.push({ factor: "farm_scale", score: r2(xs), weight: WEIGHTS.farm_scale, why: hort ? `${crop.category} crop on a ${inp.area_ha} ha farm: labour- and market-heavy at this size` : `Field crop: suits a ${inp.area_ha} ha farm` });
  }

  // Soil
  if (inp.soil) {
    const p = inp.soil.ph;
    const pS = trapezoid(p, crop.ph_abs_min, crop.ph_opt_min, crop.ph_opt_max, crop.ph_abs_max);
    factors.push({
      factor: "ph",
      score: r2(pS),
      weight: WEIGHTS.ph,
      why: pS === 1 ? `Soil pH ${p} is inside the optimal ${crop.ph_opt_min}-${crop.ph_opt_max}` : pS === 0 ? `Soil pH ${p} is outside the crop's absolute ${crop.ph_abs_min}-${crop.ph_abs_max}` : `Soil pH ${p} is outside the optimal ${crop.ph_opt_min}-${crop.ph_opt_max}`,
    });
    if (pS === 0) risks.push(`Soil pH ${p} unsuitable without liming or acidifying`);
    const xS = textureScore(inp.soil.texture, crop.soil_textures);
    factors.push({ factor: "texture", score: xS, weight: WEIGHTS.texture, why: `Soil texture is ${inp.soil.texture}; the crop prefers ${crop.soil_textures.join(", ") || "any"}` });
  }

  // Air quality (one current reading: low weight)
  if (inp.air && (inp.air.ozone_ugm3 != null || inp.air.aqi != null)) {
    const mult = crop.ozone_sensitivity === "high" ? 1 : crop.ozone_sensitivity === "medium" ? 0.6 : 0.3;
    const o3 = inp.air.ozone_ugm3;
    const o3Ex = o3 != null ? clamp01((o3 - 80) / 80) : 0;
    const aqiEx = inp.air.aqi != null ? clamp01((inp.air.aqi - 100) / 150) * 0.5 : 0;
    const aS = 1 - Math.max(o3Ex, aqiEx) * mult;
    const parts = [o3 != null ? `ozone ${o3} ug/m3 (damage starts near 80 ug/m3, 40 ppb)` : null, inp.air.aqi != null ? `US AQI ${inp.air.aqi}` : null].filter(Boolean).join(", ");
    factors.push({ factor: "air", score: r2(aS), weight: WEIGHTS.air, why: `Current ${parts}; ozone sensitivity ${crop.ozone_sensitivity}` });
    if (aS < 0.8) risks.push(`Air pollution may reduce yield (${parts})`);
  }

  // Near-term storm exposure at establishment
  if (inp.storm && offset === 0) {
    const vul = crop.waterlogging_tolerance === "low" ? 0.5 : crop.waterlogging_tolerance === "medium" ? 0.3 : 0.15;
    const sS = 1 - clamp01(inp.storm.risk_score) * vul;
    factors.push({ factor: "storm", score: r2(sS), weight: WEIGHTS.storm, why: `10-day storm risk ${inp.storm.risk_level} (${inp.storm.risk_score}); seedlings with ${crop.waterlogging_tolerance} waterlogging tolerance` });
  }

  // Additive points
  let points = deficitPoints;
  if (deficitPoints) factors.push({ factor: "rain_deficit", score: 0, weight: 0, why: `${deficitPoints} points: ${Math.round((deficitPoints / -RAIN_DEFICIT_MAX_POINTS) * 100)}% of the crop's minimum season rain is missing and irrigation is not known` });
  // Rotation rules stack (rice then wheat both earns the system bonus and pays
  // the cereal-after-cereal penalty), so the total is clamped to keep rotation
  // from outweighing climate fit.
  // Rules nest (a category rule and an id rule often describe the same effect,
  // e.g. cereal-after-cereal and maize-after-maize), so the strongest bonus and
  // the strongest penalty count, not their sum.
  const rot = rotationEffects(inp.previous, crop, inp.rotations ?? []);
  const rotationPoints = Math.max(0, ...rot.map((r) => r.points)) + Math.min(0, ...rot.map((r) => r.points));
  for (const r of rot) {
    factors.push({ factor: "rotation", score: r.points >= 0 ? 1 : 0, weight: 0, why: `After ${inp.previous!.name}: ${r.points >= 0 ? "+" : ""}${r.points} points. ${r.why}` });
    if (r.points < 0) risks.push(`Rotation: ${r.why}`);
  }
  points += Math.max(ROTATION_MIN_POINTS, Math.min(ROTATION_MAX_POINTS, rotationPoints));
  if (inp.irrigated === false && inp.area_ha != null && inp.area_ha > LARGE_RAINFED_HA && (HORTICULTURE_CATEGORIES.includes(crop.category) || LARGE_RAINFED_EXTRA_CROPS.includes(crop.id))) {
    points += LARGE_RAINFED_HORT_POINTS;
    factors.push({ factor: "large_rainfed", score: 0, weight: 0, why: `${LARGE_RAINFED_HORT_POINTS} points: ${crop.name} on a ${inp.area_ha} ha rain-fed farm; at this size it is grown under irrigation` });
    risks.push(`Rain-fed at ${inp.area_ha} ha: ${crop.name} is normally irrigated at this scale`);
  }
  for (const h of keywordHits(crop, inp.text)) {
    points += h.points;
    factors.push({ factor: `keyword:${h.rule}`, score: 0, weight: 0, why: `${h.points} points: ${h.source} answer (ask #${h.ask_id}) says "${h.sentence}"` });
    risks.push(h.risk);
  }

  const present = factors.filter((f) => f.weight > 0);
  const base = present.length ? weightedScore(present) : 50;
  const score = r1(Math.max(0, softCap(base + points)));
  const win = sowWindow(crop, inp, cycleDays);
  if (win.delay_reason) risks.unshift(win.delay_reason);

  return {
    ok: true,
    cycle_days: cycleDays,
    truncated,
    candidate: {
      crop: crop.id,
      name: crop.name,
      score,
      factors: renormalise(factors),
      role,
      sow_window: `${win.from} to ${win.to}`,
      expected_harvest: `${win.harvest_from} to ${win.harvest_to} (about ${cycleDays} days)`,
      risks,
    },
  };
}

/** Identity up to SOFT_CAP_FROM, then 90 + 10 x (1 - e^-(x-90)/10): order-preserving, below 100. */
export function softCap(x: number): number {
  return x <= SOFT_CAP_FROM ? x : SOFT_CAP_FROM + (100 - SOFT_CAP_FROM) * (1 - Math.exp(-(x - SOFT_CAP_FROM) / (100 - SOFT_CAP_FROM)));
}

/** The weakest weighted factor's score: a crop whose worst factor is better is the more robust choice. */
export function robustness(c: CropCandidate): number {
  const w = c.factors.filter((f) => f.weight > 0).map((f) => f.score);
  return w.length ? Math.min(...w) : 0;
}

/**
 * Ranking order: score; for equal scores, the higher weakest factor
 * (robustness), then fewer listed risks, then name (only for full ties).
 */
export function compareCandidates(a: CropCandidate, b: CropCandidate): number {
  return b.score - a.score || robustness(b) - robustness(a) || a.risks.length - b.risks.length || a.name.localeCompare(b.name);
}

/** The leading candidates whose scores are within TIE_MARGIN of the best one. */
export function topTies(ranked: CropCandidate[]): CropCandidate[] {
  if (!ranked.length) return [];
  return ranked.filter((c) => ranked[0].score - c.score < TIE_MARGIN);
}

/** Scores every crop; returns ranked candidates (compareCandidates order) and rejections. */
export function rankCrops(crops: CropRule[], inp: ScoreInputs, role: CropCandidate["role"] = "main") {
  const ok: { candidate: CropCandidate; cycle_days: number; truncated: boolean }[] = [];
  const rejected: { crop: string; why: string }[] = [];
  for (const c of crops) {
    const r = scoreCrop(c, inp, role);
    if (r.ok) ok.push(r);
    else rejected.push({ crop: r.crop, why: r.why });
  }
  ok.sort((a, b) => compareCandidates(a.candidate, b.candidate));
  return { ranked: ok, rejected };
}

/**
 * The first later sowing date (in 30-day steps up to 180 days) at which at
 * least `minViable` crops pass every hard constraint, for advice when sowing
 * now is a poor idea. Needs the season profile.
 */
export function nextViableWindow(crops: CropRule[], inp: ScoreInputs, minViable = 3): { offset: number; date: string; crops: string[] } | undefined {
  if (!inp.season?.length) return undefined;
  for (let off = 30; off <= 180; off += 30) {
    const { ranked } = rankCrops(crops, { ...inp, offsetDays: off, storm: undefined, forecast: undefined });
    const full = ranked.filter((r) => !r.truncated);
    if (full.length >= minViable) return { offset: off, date: addDays(inp.start, off), crops: full.slice(0, 5).map((r) => r.candidate.name) };
  }
  return undefined;
}

/**
 * Intermediary crops for a main crop: its listed intercrops (sown with it) and
 * short-cycle cover/catch crops sown after its harvest that fit the gap before
 * the same season next year. Nitrogen fixers get N_FIXER_BONUS after a heavy feeder.
 */
export function intermediaries(main: CropRule, mainCycleDays: number, all: CropRule[], inp: ScoreInputs, limit = 5): CropCandidate[] {
  const out: CropCandidate[] = [];
  const heavy = HEAVY_FEEDERS.includes(main.category);
  const add = (c: CropRule, offset: number, how: string) => {
    const r = scoreCrop(c, { ...inp, offsetDays: offset, previous: offset > 0 ? main : inp.previous }, "intermediary");
    if (!r.ok || r.truncated) return;
    const cand = r.candidate;
    if (heavy && c.nitrogen_fixer) {
      cand.score = r1(softCap(cand.score + N_FIXER_BONUS));
      cand.factors.push({ factor: "nitrogen", score: 1, weight: 0, why: `+${N_FIXER_BONUS} points: fixes nitrogen, which ${main.name} (a heavy-feeding ${main.category}) draws down` });
    }
    cand.sow_window = `${how}: ${cand.sow_window}`;
    out.push(cand);
  };
  for (const id of main.intercrops ?? []) {
    const c = all.find((x) => x.id === id);
    if (c && c.id !== main.id) add(c, 0, `Intercrop, sow with ${main.name}`);
  }
  const gap = 365 - mainCycleDays - 14;
  const taken = new Set(out.map((c) => c.crop));
  for (const c of all) {
    if (c.id === main.id || taken.has(c.id) || c.family === main.family) continue;
    const short = c.category === "cover" || FODDER_CATEGORIES.includes(c.category) || c.cycle_days_max <= 70;
    if (!short || c.cycle_days_min > gap) continue;
    add(c, mainCycleDays + 7, `Catch/cover crop after the ${main.name} harvest`);
  }
  out.sort(compareCandidates);
  return out.slice(0, limit);
}

// Growing degree days (GDD): crop-stage tracking and a harvest-date estimate.
// Pure functions, no I/O, so the monitor stage and the tests share one method.
//
// Method (the standard "averaging" method with an upper cutoff, McMaster &
// Wilhelm 1997, method 1, as used by most extension services):
//   GDD_day = max(0, (min(Tmax, upper) + Tmin) / 2 - base)
// The base temperature is the crop's `gdd_base_c`. The upper cutoff stops a hot
// afternoon from counting as extra development: above it growth does not speed up.

import type { CropRule } from "../types.js";

/**
 * Upper temperature cutoff (deg C) per crop id. 30 C is the classic maize/sorghum
 * cutoff (86 F) and is also used for wheat and most field crops; warm-season
 * crops that keep developing in heat get a higher one. Crops not listed use `default`.
 */
export const GDD_UPPER_C: Record<string, number> = {
  default: 30,
  cotton: 32,
  rice: 35,
  sorghum: 30,
  maize: 30,
  wheat: 30,
};

export function upperCutoff(cropId: string | undefined): number {
  return (cropId && GDD_UPPER_C[cropId]) || GDD_UPPER_C.default;
}

export interface DayTemps {
  date: string; // YYYY-MM-DD
  tmax: number | null | undefined;
  tmin: number | null | undefined;
}

/** Degree days for one day; null when either temperature is missing. */
export function dailyGdd(tmax: number | null | undefined, tmin: number | null | undefined, base: number, upper = GDD_UPPER_C.default): number | null {
  if (tmax == null || tmin == null || !Number.isFinite(tmax) || !Number.isFinite(tmin)) return null;
  const hi = Math.min(tmax, upper);
  const lo = Math.min(tmin, hi); // a cap below Tmin would otherwise make the mean exceed the cap
  return round2(Math.max(0, (hi + lo) / 2 - base));
}

export interface Accumulation {
  total: number;
  /** Per-day values in date order; null where temperatures were missing. */
  days: { date: string; gdd: number | null }[];
  missing: string[];
}

/** Sum degree days over the given days (one entry per date, any order). */
export function accumulate(days: DayTemps[], base: number, upper = GDD_UPPER_C.default): Accumulation {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const out: Accumulation = { total: 0, days: [], missing: [] };
  for (const d of sorted) {
    const g = dailyGdd(d.tmax, d.tmin, base, upper);
    out.days.push({ date: d.date, gdd: g });
    if (g == null) out.missing.push(d.date);
    else out.total += g;
  }
  out.total = round2(out.total);
  return out;
}

export interface StageInfo {
  stage: string;
  next_stage?: string;
  /** Accumulated GDD as a fraction of gdd_to_maturity (may exceed 1). */
  fraction: number;
  /** GDD still needed to reach the next stage, if there is one. */
  gdd_to_next?: number;
}

/** Map accumulated GDD to the crop's stages (each stage starts at its gdd_fraction). */
export function stageFor(crop: Pick<CropRule, "stages" | "gdd_to_maturity">, gddAccumulated: number): StageInfo {
  const fraction = crop.gdd_to_maturity > 0 ? gddAccumulated / crop.gdd_to_maturity : 0;
  const stages = [...(crop.stages ?? [])].sort((a, b) => a.gdd_fraction - b.gdd_fraction);
  if (stages.length === 0) return { stage: fraction >= 1 ? "mature" : "growing", fraction: round3(fraction) };
  let i = 0;
  for (let k = 0; k < stages.length; k++) if (fraction >= stages[k].gdd_fraction) i = k;
  const next = stages[i + 1];
  return {
    stage: stages[i].name,
    next_stage: next?.name,
    fraction: round3(fraction),
    gdd_to_next: next ? round2(Math.max(0, next.gdd_fraction * crop.gdd_to_maturity - gddAccumulated)) : undefined,
  };
}

export interface HarvestEstimate {
  date: string | null;
  days_remaining: number | null;
  gdd_per_day: number | null;
  basis: "climate_normals" | "recent_14d" | "season_avg" | "mature" | "none" | (string & {});
  note: string;
}

/**
 * Estimate the harvest (maturity) date from the GDD still needed and the
 * recent pace. Uses the mean of the last 14 days with data; when fewer than 7
 * such days exist, or the recent pace is ~0, falls back to the season average.
 */
export function estimateHarvest(
  accDays: { date: string; gdd: number | null }[],
  gddToMaturity: number,
  today: string,
): HarvestEstimate {
  const valid = accDays.filter((d) => d.gdd != null) as { date: string; gdd: number }[];
  const total = valid.reduce((s, d) => s + d.gdd, 0);
  const remaining = gddToMaturity - total;
  if (remaining <= 0) return { date: today, days_remaining: 0, gdd_per_day: null, basis: "mature", note: "degree days to maturity already reached" };

  const recent = valid.slice(-14);
  const recentAvg = recent.length ? recent.reduce((s, d) => s + d.gdd, 0) / recent.length : 0;
  const seasonAvg = valid.length ? total / valid.length : 0;
  let pace = recentAvg;
  let basis: HarvestEstimate["basis"] = "recent_14d";
  if (recent.length < 7 || recentAvg < 0.5) {
    pace = seasonAvg;
    basis = "season_avg";
  }
  if (pace < 0.5) {
    return { date: null, days_remaining: null, gdd_per_day: round2(pace), basis: "none", note: "too little warmth recorded to project a date (pace under 0.5 GDD/day)" };
  }
  const days = Math.ceil(remaining / pace);
  return {
    date: addDays(today, days),
    days_remaining: days,
    gdd_per_day: round2(pace),
    basis,
    note:
      basis === "recent_14d"
        ? `${round2(remaining)} GDD left at the last ${recent.length} days' pace of ${round2(pace)}/day`
        : `${round2(remaining)} GDD left at the season-average pace of ${round2(pace)}/day (recent data too thin or too cold)`,
  };
}

/**
 * Project the harvest date by walking forward through the climate normals for
 * the coming days (index 0 = tomorrow), adding each day's expected degree days
 * until the total to maturity is reached. This is what makes a winter crop's
 * date realistic: a pace taken from a warm sowing month would put wheat's
 * harvest months too early, because the cold season ahead adds degree days
 * far more slowly. Returns undefined when the normals run out first.
 */
export function projectHarvest(
  remainingGdd: number,
  today: string,
  normalMeanTempsC: number[],
  base: number,
  upper = GDD_UPPER_C.default,
): HarvestEstimate | undefined {
  if (remainingGdd <= 0) return { date: today, days_remaining: 0, gdd_per_day: null, basis: "mature", note: "degree days to maturity already reached" };
  let left = remainingGdd;
  for (let i = 0; i < normalMeanTempsC.length; i++) {
    const t = normalMeanTempsC[i]!;
    if (!Number.isFinite(t)) continue;
    left -= Math.max(0, Math.min(t, upper) - base);
    if (left <= 0) {
      const days = i + 1;
      return {
        date: addDays(today, days),
        days_remaining: days,
        gdd_per_day: round2(remainingGdd / days),
        basis: "climate_normals",
        note: `${round2(remainingGdd)} GDD left, reached in ${days} days on the 5-year average temperatures for the coming months`,
      };
    }
  }
  return undefined;
}

// ---------- photothermal development and calendar bounds ----------
//
// Pure thermal time runs far ahead for crops whose development is also held
// back by day length (winter-sown wheat in Punjab: "stem elongation" at day 23,
// harvest in February, when the real crop is tillering and is cut in April).
// Two standard, simple corrections, both applied only where the rule data
// supports them:
//
// 1. Photoperiod (long-day crops before flowering). Daily degree days are
//    multiplied by the CERES-Wheat day-length factor (Ritchie 1991):
//      f = 1 - c * (20 - DL)^2, clamped to [0.3, 1], DL = day length in hours
//    with c = 0.002 * P1D. P1D is the cultivar's photoperiod sensitivity on
//    CERES's 1-5 scale; PHOTOPERIOD below lists the crops treated as long-day and
//    the P1D used. The factor applies until the first flowering stage starts.
// 2. Calendar bounds from the crop's own cycle range: a stage cannot start
//    earlier than gdd_fraction x cycle_days_min days after sowing, and maturity
//    is not projected earlier than cycle_days_min days after sowing. A projection
//    later than cycle_days_max is kept but flagged. The report says which bound,
//    if any, decided the answer.

/** Long-day crops and their CERES photoperiod sensitivity (P1D, 1-5 scale). */
export const PHOTOPERIOD: Record<string, { p1d: number; note: string }> = {
  wheat: { p1d: 3, note: "spring bread wheat; 3 puts Ludhiana heading in late Feb and harvest in early April (checked on 2025-26 weather)" },
  barley: { p1d: 3, note: "long-day cereal" },
  oats: { p1d: 3, note: "long-day cereal" },
  mustard_rapeseed: { p1d: 2.5, note: "long-day crucifer" },
  lentil: { p1d: 2, note: "long-day cool-season pulse" },
  chickpea: { p1d: 2, note: "long-day cool-season pulse" },
  field_pea: { p1d: 2, note: "long-day cool-season pulse" },
};

/** Day length in hours (CBM model, Forsythe et al. 1995, sunrise/sunset at the top of the disc, p = 0.8333). */
export function dayLengthHours(lat: number, date: string): number {
  const d = new Date(date + "T00:00:00Z");
  const doy = Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
  const theta = 0.2163108 + 2 * Math.atan(0.9671396 * Math.tan(0.0086 * (doy - 186)));
  const phi = Math.asin(0.39795 * Math.cos(theta));
  const p = (0.8333 * Math.PI) / 180;
  const l = (Math.max(-89.9, Math.min(89.9, lat)) * Math.PI) / 180;
  const x = (Math.sin(p) + Math.sin(l) * Math.sin(phi)) / (Math.cos(l) * Math.cos(phi));
  return round2(24 - (24 / Math.PI) * Math.acos(Math.max(-1, Math.min(1, x))));
}

/** Day-length factor for one day (1 for crops not in PHOTOPERIOD). */
export function photoperiodFactor(cropId: string, lat: number, date: string): number {
  const pp = PHOTOPERIOD[cropId];
  if (!pp) return 1;
  const dl = dayLengthHours(lat, date);
  return round3(Math.max(0.3, Math.min(1, 1 - 0.002 * pp.p1d * Math.max(0, 20 - dl) ** 2)));
}

/** gdd_fraction at which the first flowering stage starts (heading, flowering, anthesis, silking, tasselling); 0.5 if none is named. */
export function floweringFraction(crop: Pick<CropRule, "stages">): number {
  const s = (crop.stages ?? []).find((x) => /head|flower|anthes|silk|tassel/i.test(x.name));
  return s ? s.gdd_fraction : 0.5;
}

type DevCrop = Pick<CropRule, "id" | "stages" | "gdd_to_maturity" | "gdd_base_c" | "cycle_days_min" | "cycle_days_max">;

/** One day's development units: degree days, slowed by day length before flowering for long-day crops. */
export function devUnits(crop: DevCrop, lat: number, date: string, gdd: number, devSoFar: number): number {
  if (!PHOTOPERIOD[crop.id] || devSoFar >= floweringFraction(crop) * crop.gdd_to_maturity) return gdd;
  return gdd * photoperiodFactor(crop.id, lat, date);
}

export interface DevAccumulation extends Accumulation {
  /** Development units (photoperiod-corrected degree days); equals `total` for day-neutral crops. */
  dev: number;
  photoperiod: boolean;
}

/** Degree days and development units since sowing, in date order. */
export function accumulateDev(days: DayTemps[], crop: DevCrop, lat: number, upper = upperCutoff(crop.id)): DevAccumulation {
  const acc = accumulate(days, crop.gdd_base_c, upper);
  let dev = 0;
  for (const d of acc.days) if (d.gdd != null) dev += devUnits(crop, lat, d.date, d.gdd, dev);
  return { ...acc, dev: round2(dev), photoperiod: !!PHOTOPERIOD[crop.id] };
}

export interface BoundedStage extends StageInfo {
  /** Set when the calendar bound, not thermal time, decided the stage. */
  bound?: string;
}

/** Stage from development units, held so that no stage starts before gdd_fraction x cycle_days_min days. */
export function boundedStage(crop: DevCrop & Pick<CropRule, "stages">, devUnitsSoFar: number, daysSinceSowing: number): BoundedStage {
  const thermal = stageFor(crop, devUnitsSoFar);
  const stages = [...(crop.stages ?? [])].sort((a, b) => a.gdd_fraction - b.gdd_fraction);
  if (!stages.length || !(crop.cycle_days_min > 0)) return thermal;
  let allowed = 0;
  for (let k = 0; k < stages.length; k++) if (stages[k].gdd_fraction * crop.cycle_days_min <= daysSinceSowing) allowed = k;
  const idx = stages.findIndex((s) => s.name === thermal.stage);
  if (idx <= allowed) return thermal;
  const s = stages[allowed];
  const next = stages[allowed + 1];
  return {
    stage: s.name,
    next_stage: next?.name,
    fraction: thermal.fraction,
    gdd_to_next: next ? round2(Math.max(0, next.gdd_fraction * crop.gdd_to_maturity - devUnitsSoFar)) : undefined,
    bound: `degree days alone say "${thermal.stage}", but ${next?.name ?? "the next stage"} cannot start before day ${Math.ceil((next?.gdd_fraction ?? 1) * crop.cycle_days_min)} (${next?.gdd_fraction ?? 1} x the crop's minimum cycle of ${crop.cycle_days_min} days)`,
  };
}

/**
 * Projects the maturity date by walking daily mean temperatures (climate
 * normals starting tomorrow) with the same development model, then applies the
 * calendar bounds. Returns undefined when maturity is not reached within the normals.
 */
export function projectMaturity(
  crop: DevCrop,
  lat: number,
  devSoFar: number,
  sown: string,
  today: string,
  normalMeanTempsC: number[],
  upper = upperCutoff(crop.id),
): HarvestEstimate | undefined {
  let date: string | undefined;
  let days = 0;
  let dev = devSoFar;
  if (dev >= crop.gdd_to_maturity) date = today;
  else {
    for (let i = 0; i < normalMeanTempsC.length; i++) {
      const t = normalMeanTempsC[i]!;
      const d = addDays(today, i + 1);
      if (Number.isFinite(t)) dev += devUnits(crop, lat, d, Math.max(0, Math.min(t, upper) - crop.gdd_base_c), dev);
      if (dev >= crop.gdd_to_maturity) {
        date = d;
        days = i + 1;
        break;
      }
    }
  }
  if (!date) return undefined;
  const thermalDate = date;
  const earliest = crop.cycle_days_min > 0 ? addDays(sown, crop.cycle_days_min) : undefined;
  const latest = crop.cycle_days_max > 0 ? addDays(sown, crop.cycle_days_max) : undefined;
  let basis = "climate_normals";
  let note = `${round2(Math.max(0, crop.gdd_to_maturity - devSoFar))} development units left, reached on ${thermalDate} on the 5-year average temperatures${PHOTOPERIOD[crop.id] ? " (day-length corrected before flowering)" : ""}`;
  if (earliest && date < earliest) {
    date = earliest > today ? earliest : today;
    basis = `climate_normals, held to the crop's minimum cycle of ${crop.cycle_days_min} days`;
    note += `; held to ${date}, the crop's minimum cycle of ${crop.cycle_days_min} days after sowing`;
  } else if (latest && date > latest) {
    basis = `climate_normals, beyond the crop's maximum cycle of ${crop.cycle_days_max} days`;
    note += `; this is later than the crop's maximum cycle of ${crop.cycle_days_max} days, so the season may be too cold for it`;
  }
  const remaining = Math.max(0, daysBetween(today, date));
  return { date, days_remaining: remaining, gdd_per_day: days ? round2((crop.gdd_to_maturity - devSoFar) / days) : null, basis: basis as HarvestEstimate["basis"], note };
}

// ---------- date helpers (UTC calendar dates) ----------

export function addDays(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);
}

/** Every date from `from` to `to` inclusive. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const round3 = (x: number) => Math.round(x * 1000) / 1000;

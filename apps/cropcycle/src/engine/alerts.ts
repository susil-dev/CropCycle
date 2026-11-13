// Daily alert rules: a pure function from the day's gathered weather, the crop
// in the ground and the disease rules to a list of alerts. Every threshold is
// in THRESHOLDS below with the reason for its value, so a judge can trace each
// alert to one number. No language model is involved.

import type { CropRule, DailyReport, DiseaseRule } from "../types.js";

export type Alert = DailyReport["alerts"][number];
export type AlertLevel = Alert["level"];

/** Every threshold the rules use. Units in the names. */
export const THRESHOLDS = {
  // Storm: STORM_ALERT_GENERAL's own grades (or the fallback's, see fallback/current.ts).
  storm_level: { MODERATE: "watch", HIGH: "warning", SEVERE: "severe" } as Record<string, AlertLevel>,

  // Frost. Air temperature at 2 m; leaf temperature on clear calm nights runs
  // 1-3 C lower, so 2 C air is already a ground-frost risk (watch) and 0 C is
  // an air frost (warning). Frost-tolerant crops (winter cereals, brassicas)
  // survive light frost, so their thresholds are 4 C lower.
  frost_watch_c: 2,
  frost_warning_c: 0,
  frost_tolerant_offset_c: -4,

  // Heat. A day whose MEAN temperature is above the crop's FAO ECOCROP absolute
  // maximum (ECOCROP ranges are for mean temperature, not daily highs) is
  // outside the crop's survivable range (warning). Otherwise, on Tmax, 35 C is
  // the common field-crop heat-stress line (pollen sterility in maize, rice and
  // wheat starts around 32-35 C) and 40 C is a warning for any crop.
  heat_generic_watch_c: 35,
  heat_generic_warning_c: 40,

  // Heavy rain, mm in one day (today's total), by the crop's waterlogging tolerance.
  // 50 mm/day is the WMO/IMD order of magnitude for "heavy rain"; a crop that
  // cannot stand wet feet gets warned earlier. The 72 h storm total is compared
  // with twice these numbers.
  rain_mm: {
    low: { watch: 30, warning: 50 },
    medium: { watch: 50, warning: 100 },
    high: { watch: 100, warning: 150 },
  } as Record<string, { watch: number; warning: number }>,
  rain_72h_factor: 2,

  // Dry spell: consecutive logged days with < 1 mm rain, by drought tolerance.
  // A rain-fed crop with low drought tolerance usually needs water within
  // 1-2 weeks without rain in the growing season. High tolerance, or a farm
  // recorded as irrigated: no alert.
  dry_day_mm: 1,
  dry_spell_days: {
    low: { watch: 10, warning: 20 },
    medium: { watch: 20, warning: 30 },
  } as Record<string, { watch: number; warning: number }>,

  // Air quality (US EPA AQI). 151+ is "Unhealthy": a warning for people working
  // the field. Crops with high ozone sensitivity get a watch from 101
  // ("unhealthy for sensitive groups") and when ozone itself is >= 100 ug/m3
  // (about 50 ppb, above the 40 ppb AOT40 level used for crop-damage limits).
  aqi_warning: 150,
  aqi_severe: 200,
  aqi_sensitive_watch: 100,
  ozone_sensitive_ugm3: 100,

  // Disease-favouring weather: a rule fires when at least `disease_days_needed`
  // of the last `disease_window_days` logged days match its `favoured_by`.
  // Daily-mean relative humidity >= 80 % counts as "humid"; leaves count as wet
  // on a day with >= 1 mm rain or mean RH >= 90 %; "dry" is < 1 mm rain and mean RH < 50 %.
  disease_window_days: 3,
  disease_days_needed: 2,
  humid_rh_pct: 80,
  wet_leaves_rain_mm: 1,
  wet_leaves_rh_pct: 90,
  dry_rh_pct: 50,

  // Harvest approaching: share of gdd_to_maturity accumulated.
  harvest_fraction: 0.9,
};

export interface DayRecord {
  date: string;
  tmax?: number | null;
  tmin?: number | null;
  precip_mm?: number | null;
  humidity_pct?: number | null;
}

export interface AlertInput {
  weather: {
    temp_max_c?: number | null;
    temp_min_c?: number | null;
    precip_mm?: number | null;
    humidity_pct?: number | null;
    /** Lowest minimum forecast over the next 3 days, if known. */
    min_next_72h_c?: number | null;
  };
  storm: { risk_level?: string | null; risk_score?: number | null; peak_gust_kmh?: number | null; precipitation_mm?: number | null };
  air: { us_aqi?: number | null; ozone?: number | null };
  /** Logged days up to and including today, any order. */
  history: DayRecord[];
  /** Farm irrigation: true = irrigated (no dry-spell alert), false = rain-fed, undefined = not known. */
  irrigated?: boolean;
  crop?: CropRule;
  /** Disease rules for the crop in the ground. */
  diseases?: DiseaseRule[];
  /** Trusted pest news that mentioned one of the crop's key pests. */
  pestNews?: { pests: string[]; text: string; sources?: string[] } | null;
  gdd?: { accumulated: number; to_maturity: number };
}

/** All alerts for the day, most severe first. */
export function evaluateAlerts(i: AlertInput): Alert[] {
  const out: Alert[] = [];
  const crop = i.crop;
  const T = THRESHOLDS;

  // storm
  const lvl = String(i.storm.risk_level ?? "").toUpperCase();
  if (T.storm_level[lvl]) {
    const bits = [
      i.storm.risk_score != null ? `risk ${fmt(i.storm.risk_score)}` : "",
      i.storm.peak_gust_kmh != null ? `gusts to ${fmt(i.storm.peak_gust_kmh)} km/h` : "",
      i.storm.precipitation_mm != null ? `${fmt(i.storm.precipitation_mm)} mm rain` : "",
    ].filter(Boolean);
    out.push({
      level: T.storm_level[lvl],
      kind: "storm",
      message: `Storm risk ${lvl}: next 72 h${bits.length ? ", " + bits.join(", ") : ""}.`,
      action:
        lvl === "MODERATE"
          ? "Secure loose covers and stakes; delay spraying (wind drift and wash-off)."
          : "Bring harvest and equipment under cover, clear drainage channels, stake tall crops, postpone field work and spraying.",
    });
  }

  // frost (today's minimum and the 72 h outlook)
  const minT = minOf(i.weather.temp_min_c, i.weather.min_next_72h_c);
  if (minT != null) {
    const off = crop?.frost_tolerant ? T.frost_tolerant_offset_c : 0;
    const level: AlertLevel | null = minT <= T.frost_warning_c + off ? "warning" : minT <= T.frost_watch_c + off ? "watch" : null;
    if (level) {
      out.push({
        level,
        kind: "frost",
        message: `Frost: minimum ${fmt(minT)} C expected${crop ? ` (${crop.name}${crop.frost_tolerant ? ", frost tolerant" : ""})` : ""}.`,
        action: "Irrigate the evening before (moist soil holds heat), cover seedlings or nursery beds, avoid fertilising with nitrogen right before the cold night.",
      });
    }
  }

  // heat
  // The crop's temp_abs_max is an ECOCROP limit on MEAN temperature, so it is
  // compared with the day's mean ((Tmax + Tmin) / 2), not with Tmax.
  const tmax = i.weather.temp_max_c;
  const tmin = i.weather.temp_min_c;
  const tmean = tmax != null && tmin != null ? (tmax + tmin) / 2 : null;
  if (tmax != null) {
    let level: AlertLevel | null = null;
    let why = "";
    if (crop && tmean != null && tmean > crop.temp_abs_max) {
      level = "warning";
      why = `day mean ${fmt(tmean)} C is above ${crop.name}'s absolute maximum mean temperature of ${crop.temp_abs_max} C`;
    } else if (tmax > T.heat_generic_warning_c) {
      level = "warning";
      why = `above ${T.heat_generic_warning_c} C`;
    } else if (tmax > T.heat_generic_watch_c) {
      level = "watch";
      why = `above the ${T.heat_generic_watch_c} C heat-stress line`;
    }
    if (level) {
      out.push({
        level,
        kind: "heat",
        message: `Heat stress: maximum ${fmt(tmax)} C, ${why}.`,
        action: "Irrigate early morning or evening, mulch to keep soil cool, avoid spraying in the heat of the day, shade nursery beds.",
      });
    }
  }

  // heavy rain / waterlogging
  const tol = crop?.waterlogging_tolerance ?? "medium";
  const r = T.rain_mm[tol] ?? T.rain_mm.medium;
  const day = i.weather.precip_mm ?? null;
  const r72 = i.storm.precipitation_mm ?? null;
  const rainLevel: AlertLevel | null =
    (day != null && day >= r.warning) || (r72 != null && r72 >= r.warning * T.rain_72h_factor)
      ? "warning"
      : (day != null && day >= r.watch) || (r72 != null && r72 >= r.watch * T.rain_72h_factor)
        ? "watch"
        : null;
  if (rainLevel) {
    out.push({
      level: rainLevel,
      kind: "rain",
      message: `Heavy rain: ${day != null ? `${fmt(day)} mm today` : ""}${day != null && r72 != null ? ", " : ""}${r72 != null ? `${fmt(r72)} mm over 72 h` : ""}; waterlogging tolerance ${tol}.`,
      action: "Open field drains and furrow ends, do not irrigate, hold off fertiliser (it will wash out), check low corners for standing water after the rain.",
    });
  }

  // dry spell
  const dryRule = crop && i.irrigated !== true ? T.dry_spell_days[crop.drought_tolerance] : undefined;
  if (dryRule) {
    const n = dryRun(i.history);
    const level: AlertLevel | null = n >= dryRule.warning ? "warning" : n >= dryRule.watch ? "watch" : null;
    if (level) {
      out.push({
        level,
        kind: "dry",
        message: `Dry spell: ${n} days in a row with under ${T.dry_day_mm} mm rain logged; ${crop!.name} has ${crop!.drought_tolerance} drought tolerance${i.irrigated === false ? " and the field is rain-fed" : ""}.`,
        action:
          i.irrigated === false
            ? "Check soil moisture at root depth; give protective irrigation if any water is available, mulch to cut evaporation, delay top-dressing nitrogen until it rains."
            : "Check soil moisture at root depth; irrigate if the soil is dry (irrigation status of this farm is not recorded), mulch to cut evaporation.",
      });
    }
  }

  // air quality
  const aqi = i.air.us_aqi;
  const sensitive = crop?.ozone_sensitivity === "high";
  if (aqi != null) {
    let level: AlertLevel | null = aqi > T.aqi_severe ? "severe" : aqi > T.aqi_warning ? "warning" : sensitive && aqi > T.aqi_sensitive_watch ? "watch" : null;
    if (level) {
      out.push({
        level,
        kind: "air",
        message: `Poor air: US AQI ${fmt(aqi)}${sensitive ? `; ${crop!.name} is ozone sensitive` : ""}.`,
        action: "Wear a mask for field work and limit exertion; do not burn crop residue; expect slower growth on sensitive crops if it persists.",
      });
    }
  }
  if (sensitive && i.air.ozone != null && i.air.ozone >= T.ozone_sensitive_ugm3) {
    out.push({
      level: "watch",
      kind: "air",
      message: `Ozone: ${fmt(i.air.ozone)} ug/m3; ${crop!.name} is ozone sensitive.`,
      action: "Avoid irrigating or spraying during the afternoon ozone peak (open stomata take up more ozone); watch for bronzing or stippling on upper leaves.",
    });
  }

  // disease-favouring weather
  for (const d of i.diseases ?? []) {
    const n = favouredDays(d, i.history);
    if (n >= T.disease_days_needed) {
      const remedy = d.remedies?.cultural?.[0];
      out.push({
        level: "watch",
        kind: "disease",
        message: `${d.name} weather: ${n} of the last ${T.disease_window_days} days favoured it (${describeFavour(d.favoured_by)}). No symptoms needed yet; scout the field.`,
        action: remedy ? `Scout for ${d.symptoms?.[0] ?? "symptoms"}. Prevent: ${remedy}` : `Scout for ${d.symptoms?.[0] ?? "symptoms"}.`,
      });
    }
  }

  // pest news
  if (i.pestNews && i.pestNews.pests.length) {
    out.push({
      level: "watch",
      kind: "pest",
      message: `Pest news: ${i.pestNews.pests.join(", ")} reported in recent news for this country. ${i.pestNews.text.slice(0, 200)}`,
      action: `Scout the field for ${i.pestNews.pests.join(", ")}; check the local extension service's advisory before spraying.`,
    });
  }

  // harvest approaching
  if (i.gdd && i.gdd.to_maturity > 0) {
    const f = i.gdd.accumulated / i.gdd.to_maturity;
    if (f >= T.harvest_fraction) {
      out.push({
        level: "info",
        kind: "harvest",
        message: `Harvest approaching: ${Math.round(f * 100)} % of the degree days to maturity accumulated.`,
        action: "Plan labour, storage and transport; run the sell stage to compare markets before harvest.",
      });
    }
  }

  const rank: Record<AlertLevel, number> = { severe: 0, warning: 1, watch: 2, info: 3 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** Days among the last `disease_window_days` logged days whose weather matches the rule. */
export function favouredDays(d: Pick<DiseaseRule, "favoured_by">, history: DayRecord[]): number {
  const f = d.favoured_by ?? {};
  if (f.temp_min_c == null && f.temp_max_c == null && !f.humid && !f.wet_leaves && !f.dry) return 0; // no conditions: never fires
  const recent = [...history].sort((a, b) => a.date.localeCompare(b.date)).slice(-THRESHOLDS.disease_window_days);
  return recent.filter((day) => dayFavours(f, day)).length;
}

/** True only when every stated condition is met and the data to check it exists. */
export function dayFavours(f: DiseaseRule["favoured_by"], day: DayRecord): boolean {
  const T = THRESHOLDS;
  if (f.temp_min_c != null || f.temp_max_c != null) {
    if (day.tmax == null || day.tmin == null) return false;
    const mean = (day.tmax + day.tmin) / 2;
    if (f.temp_min_c != null && mean < f.temp_min_c) return false;
    if (f.temp_max_c != null && mean > f.temp_max_c) return false;
  }
  if (f.humid) {
    if (day.humidity_pct == null || day.humidity_pct < T.humid_rh_pct) return false;
  }
  if (f.wet_leaves) {
    const wet = (day.precip_mm != null && day.precip_mm >= T.wet_leaves_rain_mm) || (day.humidity_pct != null && day.humidity_pct >= T.wet_leaves_rh_pct);
    if (!wet) return false;
  }
  if (f.dry) {
    if (day.precip_mm == null || day.humidity_pct == null) return false;
    if (day.precip_mm >= T.dry_day_mm || day.humidity_pct >= T.dry_rh_pct) return false;
  }
  return true;
}

/** Consecutive days, ending at the latest logged day, with < dry_day_mm rain. A gap in the log ends the run. */
export function dryRun(history: DayRecord[]): number {
  const days = [...history].sort((a, b) => b.date.localeCompare(a.date));
  let n = 0;
  let expect: string | undefined;
  for (const d of days) {
    if (expect && d.date !== expect) break;
    if (d.precip_mm == null || d.precip_mm >= THRESHOLDS.dry_day_mm) break;
    n++;
    const prev = new Date(d.date + "T00:00:00Z");
    prev.setUTCDate(prev.getUTCDate() - 1);
    expect = prev.toISOString().slice(0, 10);
  }
  return n;
}

/**
 * Identity of an alert for de-duplication within one day: kind, level and the
 * subject (the message text before the first colon, e.g. "Late blight weather").
 * The numbers after the colon may shift between two runs on the same day.
 */
export function alertKey(a: Pick<Alert, "kind" | "level" | "message">): string {
  return `${a.kind}|${a.level}|${a.message.split(":")[0].trim().toLowerCase()}`;
}

/** Alerts whose key is not already among `existing`. Also removes repeats within `alerts`. */
export function dedupeAlerts<A extends Pick<Alert, "kind" | "level" | "message">>(alerts: A[], existing: Pick<Alert, "kind" | "level" | "message">[]): A[] {
  const seen = new Set(existing.map(alertKey));
  const out: A[] = [];
  for (const a of alerts) {
    const k = alertKey(a);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(a);
  }
  return out;
}

function describeFavour(f: DiseaseRule["favoured_by"]): string {
  const parts: string[] = [];
  if (f.temp_min_c != null && f.temp_max_c != null) parts.push(`mean ${f.temp_min_c}-${f.temp_max_c} C`);
  else if (f.temp_min_c != null) parts.push(`mean >= ${f.temp_min_c} C`);
  else if (f.temp_max_c != null) parts.push(`mean <= ${f.temp_max_c} C`);
  if (f.humid) parts.push("humid");
  if (f.wet_leaves) parts.push("wet leaves");
  if (f.dry) parts.push("dry");
  return parts.join(", ");
}

function minOf(...xs: (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => x != null && Number.isFinite(x));
  return v.length ? Math.min(...v) : null;
}

const fmt = (x: number) => String(Math.round(x * 10) / 10);

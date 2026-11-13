// Free, key-less soil properties from ISRIC SoilGrids v2 (250 m global grid),
// used as the fallback for the SOIL_PROPERTY_LOOKUP intent we would like
// Telegraph to offer. Returns topsoil (0-30 cm) pH, clay/sand/silt shares,
// organic carbon and a coarse texture class matching CropRule.soil_textures.

import type { SoilTexture } from "../types.js";
import { getJson } from "./weather.js";

const BASE = "https://rest.isric.org/soilgrids/v2.0/properties/query";
const DEPTHS: [string, number][] = [["0-5cm", 5], ["5-15cm", 10], ["15-30cm", 15]]; // label, thickness (weight)

export interface SoilValue {
  ph: number;
  clay_pct: number;
  sand_pct: number;
  silt_pct: number;
  soc_g_kg: number | null;
  texture: SoilTexture;
  /** The point actually used (may be nudged from the farm's point). */
  lat: number;
  lon: number;
}

export function soilUrl(lat: number, lon: number): string {
  const props = ["phh2o", "clay", "sand", "silt", "soc"].map((p) => `property=${p}`).join("&");
  const depths = DEPTHS.map(([d]) => `depth=${d}`).join("&");
  return `${BASE}?lon=${lon}&lat=${lat}&${props}&${depths}&value=mean`;
}

/**
 * Texture class from the USDA texture triangle, collapsed to three classes:
 *   organic: soil organic carbon >= 120 g/kg (about 20% organic matter, peat-like)
 *   heavy:   clay >= 35%                       (clay, silty clay, heavy clay loam)
 *   light:   sand >= 70% and clay < 15%        (sand, loamy sand, sandy loam on the sandy side)
 *   medium:  everything else                   (loams, silt loams, clay loams)
 */
export function textureClass(clayPct: number, sandPct: number, socGkg?: number | null): SoilTexture {
  if (socGkg != null && socGkg >= 120) return "organic";
  if (clayPct >= 35) return "heavy";
  if (sandPct >= 70 && clayPct < 15) return "light";
  return "medium";
}

/** Thickness-weighted 0-30 cm mean of one SoilGrids layer, already divided by its d_factor. Null if any depth is null. */
function layerMean(body: any, name: string): number | null {
  const layer = body?.properties?.layers?.find((l: any) => l.name === name);
  if (!layer) return null;
  const factor = Number(layer.unit_measure?.d_factor ?? 1) || 1;
  let sum = 0, w = 0;
  for (const [label, thick] of DEPTHS) {
    const v = layer.depths?.find((d: any) => d.label === label)?.values?.mean;
    if (typeof v !== "number") return null;
    sum += (v / factor) * thick;
    w += thick;
  }
  return w ? sum / w : null;
}

/** Parses a SoilGrids response. After each layer's d_factor: pH units, clay/sand/silt in %, soc in g/kg. Null when pH or texture is missing. */
export function parseSoilGrids(body: any, lat: number, lon: number): SoilValue | null {
  const ph = layerMean(body, "phh2o");
  const clay = layerMean(body, "clay");
  const sand = layerMean(body, "sand");
  const silt = layerMean(body, "silt");
  // soc is published as dg/kg with d_factor 10, so after the factor it is g/kg.
  const soc = layerMean(body, "soc");
  if (ph == null || clay == null || sand == null) return null;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return {
    ph: r1(ph),
    clay_pct: r1(clay),
    sand_pct: r1(sand),
    silt_pct: r1(silt ?? Math.max(0, 100 - clay - sand)),
    soc_g_kg: soc == null ? null : r1(soc),
    texture: textureClass(clay, sand, soc),
    lat,
    lon,
  };
}

/** Total time allowed for all SoilGrids attempts together; after it the plan goes on without soil. */
export const SOIL_DEADLINE_MS = 20_000;

export type SoilResult =
  | { status: "ok"; url: string; tried: string[]; value: SoilValue }
  /** Every point answered, all with null values: masked cell (water, ice, towns). Evidence for the land check. */
  | { status: "no_data"; tried: string[] }
  /** Some point failed or the deadline passed before an answer: soil unknown, says nothing about land. */
  | { status: "failed"; tried: string[]; error: string };

/**
 * SoilGrids for a point. SoilGrids is sometimes slow and returns nulls for
 * points on water, towns or masked cells, so: try the point, then points
 * nudged ~0.02 degrees (about 2 km) north, east, south and west. All attempts
 * together share one deadline (default SOIL_DEADLINE_MS); each request gets
 * the time that is left and no retries of its own.
 */
export async function soilGrids(lat: number, lon: number, deadlineMs = SOIL_DEADLINE_MS): Promise<SoilResult> {
  const points: [number, number][] = [[lat, lon], [lat + 0.02, lon], [lat, lon + 0.02], [lat - 0.02, lon], [lat, lon - 0.02]];
  const tried: string[] = [];
  const end = Date.now() + deadlineMs;
  let failed: string | undefined;
  for (const [la, lo] of points) {
    const left = end - Date.now();
    if (left <= 0) return { status: "failed", tried, error: `deadline of ${Math.round(deadlineMs / 1000)} s reached after ${tried.length} point(s)${failed ? ` (${failed})` : ""}` };
    const pla = Math.round(la * 1e4) / 1e4, plo = Math.round(lo * 1e4) / 1e4;
    const url = soilUrl(pla, plo);
    tried.push(url);
    try {
      // Race the request against the deadline as well, in case fetch ignores its abort signal.
      const body = await Promise.race([
        getJson(url, Math.max(1, left), 0),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("deadline")), Math.max(1, left)).unref?.()),
      ]);
      const v = parseSoilGrids(body, pla, plo);
      if (v) return { status: "ok", url, tried, value: v };
    } catch (e) {
      failed = e instanceof Error ? e.message : String(e);
    }
  }
  return failed ? { status: "failed", tried, error: failed } : { status: "no_data", tried };
}

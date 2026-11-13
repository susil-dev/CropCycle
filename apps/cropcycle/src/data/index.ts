// Loads the local rule database (the JSON files next to this module).
// A missing file loads as an empty list, so stages can be developed independently.

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CropRule, DiseaseRule, MarketRule, RotationRule } from "../types.js";

const here = dirname(fileURLToPath(import.meta.url));

function load<T>(file: string): T[] {
  const path = resolve(here, file);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T[]) : [];
}

export const crops: CropRule[] = load("crops.json");
export const rotations: RotationRule[] = load("rotations.json");
export const diseases: DiseaseRule[] = load("diseases.json");
export const markets: MarketRule[] = load("markets.json");

export function cropById(id: string): CropRule | undefined {
  return crops.find((c) => c.id === id);
}

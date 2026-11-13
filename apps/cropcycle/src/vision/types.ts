// The common shape of a crop-photo provider. analyzePhoto() (stages/monitor.ts)
// tries providers in order until one gives a confident result.

import type { Bought, DiseaseRule } from "../types.js";

export interface LoadedImage {
  /** What the caller passed: a local path or an https URL. */
  source: string;
  isUrl: boolean;
  bytes: Buffer;
  mime: string;
  sha256: string;
}

export interface VisionHint {
  farmId?: number;
  /** CropRule id of the crop the farmer says is in the photo, if known. */
  crop?: string;
  /** Disease rules to match against (already narrowed to the crop when known). */
  rules: DiseaseRule[];
}

export interface VisionResult {
  /** Ranked labels; for the local model these are PlantVillage class names, for others free text. */
  labels: { label: string; confidence: number }[];
  caption?: string;
  /** Crop and growth stage as the provider sees them, when it says. */
  crop?: string;
  growth_stage?: string;
  /** true / false when the provider says so outright, otherwise undefined. */
  healthy?: boolean;
  notes: string[];
  /** Ledger rows for any outside call the provider made. */
  evidence: Bought[];
}

export interface VisionProvider {
  /** "telegraph:IMAGE_CAPTIONING_GENERAL", "local:<model>", "claude", ... */
  name: string;
  available(image: LoadedImage): Promise<boolean>;
  analyze(image: LoadedImage, hint: VisionHint): Promise<VisionResult>;
}

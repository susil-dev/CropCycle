// The crop-photo provider chain and the rule-based reading of each provider's
// output. Providers are tried in order (Telegraph caption, local classifier,
// Claude); the first CONFIDENT reading wins. An uncertain reading is kept and
// reported only if nothing better turns up. With no reading at all the caller
// falls back to a manual self-check list. A diagnosis is never invented.

import type { Bought, DiseaseRule, PhotoReport } from "../types.js";
import { claudeProvider } from "./claude.js";
import { localProvider } from "./local.js";
import { prettyPvLabel, pvCovers, pvCropId, pvIsHealthy, pvLabelIsCrop, ruleForLabel, scoreText } from "./match.js";
import { telegraphProvider } from "./telegraph.js";
import type { LoadedImage, VisionHint, VisionProvider, VisionResult } from "./types.js";

/**
 * A top label at or above this confidence is a diagnosis; below it the photo is
 * reported as "uncertain" with the top 3 candidates. 0.5 means the model puts
 * more weight on its top class than on all 37 others together. On the held-out
 * PlantVillage split, predictions at >= 0.5 were right far more often than the
 * overall rate (see models/.../model_card.json and the decisions file).
 */
export const CONFIDENCE_MIN = 0.5;
/**
 * A caption is matched by keywords, so it needs more than the disease's name to
 * count as a diagnosis: 0.8 means the name (0.5) plus the pathogen or symptoms.
 * Chemical remedies are never attached to a caption-based reading, nor to any
 * free-text reading below this bar; the farmer gets cultural and biological ones.
 */
export const CAPTION_CONFIDENCE_MIN = 0.8;
/** With a known crop, the model must give at least this much total weight to that crop's classes. */
export const CROP_MASS_MIN = 0.2;

export const DEFAULT_PROVIDERS: VisionProvider[] = [telegraphProvider, localProvider, claudeProvider];

export type ReadingStatus = "confident" | "uncertain" | "not_covered" | "empty";

export interface Reading {
  status: ReadingStatus;
  diagnoses: PhotoReport["diagnoses"];
  healthy: boolean | null;
  crop?: string;
  growth_stage?: string;
  /** The matched rule of the top diagnosis, when confident and diseased. */
  rule?: DiseaseRule;
  /** Chemical remedies must not be attached (free-text reading). */
  withholdChemical?: boolean;
  notes: string[];
}

/** Reads PlantVillage-class output (the local model). Pure. */
export function readPlantVillage(labels: { label: string; confidence: number }[], rules: DiseaseRule[], crop?: string): Reading {
  const notes: string[] = [];
  if (!labels.length) return { status: "empty", diagnoses: [], healthy: null, notes };
  let ranked = labels;
  if (crop) {
    if (!pvCovers(crop)) {
      const top3 = labels.slice(0, 3).map((l) => `${prettyPvLabel(l.label)} ${l.confidence.toFixed(2)}`).join(", ");
      notes.push(`The PlantVillage model does not cover ${crop} (it knows 14 crops: apple, blueberry, cherry, maize, grape, orange, peach, bell pepper, potato, raspberry, soybean, squash, strawberry, tomato), so no label is forced. For reference only, its top guesses were: ${top3}.`);
      return { status: "not_covered", diagnoses: [], healthy: null, notes };
    }
    const own = labels.filter((l) => pvLabelIsCrop(l.label, crop));
    const mass = own.reduce((s, l) => s + l.confidence, 0);
    if (mass < CROP_MASS_MIN) {
      notes.push(`The model gives only ${(mass * 100).toFixed(0)} % weight to ${crop} classes; its top class is ${prettyPvLabel(labels[0].label)} (${labels[0].confidence.toFixed(2)}). Check that the photo shows a ${crop} leaf.`);
      return { status: "uncertain", diagnoses: top3(labels, rules, crop), healthy: null, notes };
    }
    ranked = own.map((l) => ({ label: l.label, confidence: mass > 0 ? l.confidence / mass : 0 })).sort((a, b) => b.confidence - a.confidence);
    notes.push(`Restricted to ${crop} classes (${(mass * 100).toFixed(0)} % of the model's weight); confidences are renormalised over those classes.`);
  }
  const top = ranked[0];
  const diagnoses = top3(ranked, rules, crop);
  if (top.confidence < CONFIDENCE_MIN) {
    notes.push(`Uncertain: top class ${prettyPvLabel(top.label)} at ${top.confidence.toFixed(2)} is below the ${CONFIDENCE_MIN} threshold. Top 3 candidates listed; no remedy attached.`);
    return { status: "uncertain", diagnoses, healthy: null, notes };
  }
  const healthy = pvIsHealthy(top.label);
  const rule = healthy ? undefined : ruleForLabel(top.label, rules, crop);
  if (!healthy && !rule) notes.push(`No disease rule in the database lists the label ${top.label}, so no remedy can be attached.`);
  return { status: "confident", diagnoses, healthy, crop: crop ?? pvCropId(top.label), rule, notes };
}

/** Reads free-text labels (Telegraph caption scores, Claude). Pure. */
export function readTextLabels(r: Pick<VisionResult, "labels" | "healthy" | "crop" | "growth_stage">, rules: DiseaseRule[], crop?: string, source: "caption" | "model" = "model"): Reading {
  const notes: string[] = [];
  const bar = source === "caption" ? CAPTION_CONFIDENCE_MIN : CONFIDENCE_MIN;
  const mapped = r.labels
    .map((l) => {
      const rule = rules.find((x) => x.id === l.label) ?? ruleForLabel(l.label, rules, crop) ?? strongText(l.label, rules);
      return { label: l.label, confidence: l.confidence, rule: rule?.id, name: rule?.name };
    })
    .sort((a, b) => b.confidence - a.confidence);
  const top = mapped[0];
  if (top && top.confidence >= bar) {
    const rule = rules.find((x) => x.id === top.rule);
    if (!rule) notes.push(`Top label "${top.label}" matches no disease rule, so no remedy can be attached.`);
    const withholdChemical = source === "caption" || top.confidence < CAPTION_CONFIDENCE_MIN;
    if (withholdChemical && rule) notes.push(`Chemical remedies withheld: this diagnosis comes from ${source === "caption" ? "matching words in a caption" : "a free-text answer below " + CAPTION_CONFIDENCE_MIN}, so confirm it in the field (or with a lab) before spraying.`);
    return { status: "confident", diagnoses: mapped.slice(0, 3), healthy: false, crop: r.crop ?? crop, growth_stage: r.growth_stage, rule, withholdChemical, notes };
  }
  if (!top && r.healthy === true) return { status: "confident", diagnoses: [], healthy: true, crop: r.crop ?? crop, growth_stage: r.growth_stage, notes };
  if (top) {
    notes.push(`Uncertain: top label "${top.label}" at ${top.confidence.toFixed(2)} is below ${bar}.`);
    return { status: "uncertain", diagnoses: mapped.slice(0, 3), healthy: null, crop: r.crop ?? crop, growth_stage: r.growth_stage, notes };
  }
  return { status: "empty", diagnoses: [], healthy: null, notes };
}

function strongText(label: string, rules: DiseaseRule[]): DiseaseRule | undefined {
  const h = scoreText(label, rules)[0];
  return h && h.score >= 0.5 ? h.rule : undefined;
}

function top3(ranked: { label: string; confidence: number }[], rules: DiseaseRule[], crop?: string): PhotoReport["diagnoses"] {
  return ranked.slice(0, 3).map((l) => {
    const rule = pvIsHealthy(l.label) ? undefined : ruleForLabel(l.label, rules, crop);
    return { label: l.label, confidence: Math.round(l.confidence * 1e4) / 1e4, rule: rule?.id, name: rule?.name ?? prettyPvLabel(l.label) };
  });
}

export interface ChainResult {
  provider: string;
  reading: Reading | undefined;
  caption?: string;
  notes: string[];
  evidence: Bought[];
}

/** Tries each provider in order; stops at the first confident reading. */
export async function runChain(image: LoadedImage, hint: VisionHint, providers = DEFAULT_PROVIDERS): Promise<ChainResult> {
  const notes: string[] = [];
  const evidence: Bought[] = [];
  let best: { provider: string; reading: Reading; caption?: string } | undefined;
  for (const p of providers) {
    let ok = false;
    try {
      ok = await p.available(image);
    } catch (e) {
      notes.push(`${p.name}: availability check failed: ${msg(e)}`);
    }
    if (!ok) {
      notes.push(`${p.name}: not available for this photo${p.name.startsWith("telegraph") ? " (needs a public https URL)" : p.name === "claude" ? " (no ANTHROPIC_API_KEY)" : p.name.startsWith("local") ? " (model not installed: run `npx tsx scripts/fetch-model.ts`)" : ""}`);
      continue;
    }
    try {
      const r = await p.analyze(image, hint);
      evidence.push(...r.evidence);
      notes.push(...r.notes.map((n) => `${p.name}: ${n}`));
      const reading = p.name.startsWith("local:") ? readPlantVillage(r.labels, hint.rules, hint.crop) : readTextLabels(r, hint.rules, hint.crop, p.name.startsWith("telegraph:") ? "caption" : "model");
      if (reading.status === "confident") return { provider: p.name, reading, caption: r.caption, notes, evidence };
      if (reading.status !== "empty" && (!best || rankStatus(reading.status) < rankStatus(best.reading.status))) best = { provider: p.name, reading, caption: r.caption };
    } catch (e) {
      notes.push(`${p.name}: failed: ${msg(e)}`);
    }
  }
  return best ? { ...best, notes, evidence } : { provider: "manual", reading: undefined, notes, evidence };
}

const rankStatus = (s: ReadingStatus) => ({ confident: 0, uncertain: 1, not_covered: 2, empty: 3 })[s];
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

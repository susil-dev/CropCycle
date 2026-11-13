// Maps what a vision provider said to the rule database:
//   - PlantVillage class names ("Tomato___Late_blight") -> DiseaseRule via `classifier_labels`
//   - free text (a caption, a model's label) -> DiseaseRule via a transparent keyword scorer
// Pure functions, so the mapping is testable and the same for every provider.

import type { DiseaseRule } from "../types.js";

/** PlantVillage crop prefixes and the CropRule ids each may correspond to. */
export const PV_CROPS: Record<string, string[]> = {
  Apple: ["apple"],
  Blueberry: ["blueberry"],
  "Cherry_(including_sour)": ["cherry", "sour_cherry"],
  "Corn_(maize)": ["maize", "corn"],
  Grape: ["grape", "grapevine"],
  Orange: ["orange", "citrus"],
  Peach: ["peach"],
  "Pepper,_bell": ["pepper", "bell_pepper", "capsicum", "sweet_pepper", "chili_pepper"],
  Potato: ["potato"],
  Raspberry: ["raspberry"],
  Soybean: ["soybean", "soya", "soy"],
  Squash: ["squash", "pumpkin", "zucchini"],
  Strawberry: ["strawberry"],
  Tomato: ["tomato"],
};

export function splitPvLabel(label: string): { crop: string; condition: string } {
  const [crop, condition = ""] = label.split("___");
  return { crop, condition };
}

/** Does the PlantVillage crop prefix of `label` correspond to this CropRule id? */
export function pvLabelIsCrop(label: string, cropId: string): boolean {
  const ids = PV_CROPS[splitPvLabel(label).crop] ?? [];
  return ids.includes(cropId.toLowerCase());
}

/** CropRule ids the PlantVillage model covers. */
export function pvCovers(cropId: string): boolean {
  return Object.values(PV_CROPS).some((ids) => ids.includes(cropId.toLowerCase()));
}

export function pvIsHealthy(label: string): boolean {
  return /___healthy$/i.test(label);
}

/** First PlantVillage crop id for a label, e.g. "Corn_(maize)___Common_rust_" -> "maize". */
export function pvCropId(label: string): string | undefined {
  return PV_CROPS[splitPvLabel(label).crop]?.[0];
}

/** Disease rule whose `classifier_labels` contains this label (case-insensitive), preferring the given crop. */
export function ruleForLabel(label: string, rules: DiseaseRule[], cropId?: string): DiseaseRule | undefined {
  const l = label.trim().toLowerCase();
  const hits = rules.filter((r) => (r.classifier_labels ?? []).some((c) => c.trim().toLowerCase() === l));
  return (cropId && hits.find((r) => r.crop === cropId)) || hits[0];
}

/** Human-readable form of a PlantVillage label: "Corn (maize): Common rust". */
export function prettyPvLabel(label: string): string {
  const { crop, condition } = splitPvLabel(label);
  const c = crop.replace(/_/g, " ").replace(/,/g, "").trim();
  const d = condition.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  return d ? `${c}: ${d}` : c;
}

// ---------- keyword scorer ----------

const STOP = new Set(
  "with from that this have into onto over under leaf leaves plant plants on of the and or in a an to is are as at by for its their which may can will be been also then than more most some other spots spot small large".split(" "),
);

/** Lower-case word tokens, at least 4 letters, not stop words. */
export function keywords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => w.length >= 4 && !STOP.has(w));
}

// ---------- negation and hedging ----------
//
// Captions and news are written by others (an untrusted miner, a journalist).
// "No signs of late blight" must not become a late-blight diagnosis. The text is
// split into clauses (sentence ends, and "but", "however", "although",
// "whereas", "except"); inside a clause, every word after a negation cue is
// negated (weight 0) and every word after a hedge cue is hedged (weight 0.5).
// A clause with a trailing negation ("late blight is not present", "... was
// ruled out", "... is unlikely") negates the words before that cue too.

const NEGATORS = new Set(["no", "not", "without", "none", "never", "nor", "free", "absence", "absent", "lack", "lacks", "lacking", "unlikely", "excluded", "isn", "aren", "wasn", "weren", "doesn", "don", "didn", "negative"]);
const HEDGES = new Set(["possibly", "possible", "may", "might", "could", "perhaps", "suspected", "suspect", "maybe", "probably", "uncertain", "unclear"]);
const CLAUSE = /[.;!?\n]+|\b(?:but|however|although|though|whereas|except)\b/;
const TRAILING_NEG = /\b(?:(?:is|are|was|were|appears?|seems?)\s+(?:not|absent|unlikely)|not\s+(?:present|seen|detected|visible|found|observed)|ruled\s+out|unlikely|absent)\b/;

export interface WeightedClause {
  words: string[];
  weights: number[];
}

/** Clauses of `text` with a weight per word: 1 asserted, 0.5 hedged, 0 negated. */
export function weightedClauses(text: string): WeightedClause[] {
  const out: WeightedClause[] = [];
  for (const raw of text.toLowerCase().split(CLAUSE)) {
    if (!raw || !raw.trim()) continue;
    const words = raw.match(/[a-z0-9]+/g) ?? [];
    const weights: number[] = [];
    let w = 1;
    for (let i = 0; i < words.length; i++) {
      const x = words[i]!;
      const ruleOut = (x === "rule" || x === "rules" || x === "ruled") && words[i + 1] === "out";
      if (NEGATORS.has(x) || ruleOut) w = 0;
      else if (HEDGES.has(x) && w > 0.5) w = 0.5;
      weights.push(w);
    }
    // "disease-free", "rust free": the word before "free" is negated
    for (let i = 0; i + 1 < words.length; i++) if (words[i + 1] === "free") weights[i] = 0;
    // trailing negation: negate everything before the cue
    const m = TRAILING_NEG.exec(words.join(" "));
    if (m) {
      const cut = words.join(" ").slice(0, m.index).split(" ").filter(Boolean).length;
      for (let i = 0; i < cut; i++) weights[i] = 0;
    }
    out.push({ words, weights });
  }
  return out;
}

/** Strongest weight of any occurrence of `phrase` (0 when absent or only negated). */
export function phraseWeight(clauses: WeightedClause[], phrase: string): number {
  const p = phrase.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  if (!p.length || p.join(" ").length < 3) return 0;
  let best = 0;
  for (const c of clauses) {
    for (let i = 0; i + p.length <= c.words.length; i++) {
      let ok = true;
      for (let k = 0; k < p.length; k++) if (c.words[i + k] !== p[k]) { ok = false; break; }
      if (ok) best = Math.max(best, Math.min(...c.weights.slice(i, i + p.length)));
    }
  }
  return best;
}

/** Words of `text` with their strongest weight (negated words are absent). */
function wordWeights(clauses: WeightedClause[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of clauses) c.words.forEach((w, i) => { if (c.weights[i]! > 0) m.set(w, Math.max(m.get(w) ?? 0, c.weights[i]!)); });
  return m;
}

export interface KeywordHit {
  rule: DiseaseRule;
  score: number;
  hits: string[];
}

/**
 * Scores each rule against a free-text description. Weights (summed, capped at 1):
 *   disease name as a phrase         0.5
 *   a classifier label's condition   0.3  (e.g. "late blight" from Tomato___Late_blight)
 *   pathogen genus                   0.3
 *   each symptom with >= half of its keywords present   0.1, at most 0.3
 *   the crop's id named              0.1
 * Each term counts at its weight in the text: 1 asserted, 0.5 hedged
 * ("possibly late blight"), 0 negated ("no signs of late blight").
 * The score is a transparent match strength, not a calibrated probability.
 */
export function scoreText(text: string, rules: DiseaseRule[]): KeywordHit[] {
  const clauses = weightedClauses(text);
  const words = wordWeights(clauses);
  const has = (phrase: string) => phraseWeight(clauses, phrase);
  const tag = (w: number) => (w < 1 ? " (hedged)" : "");
  const out: KeywordHit[] = [];
  for (const r of rules) {
    let s = 0;
    const hits: string[] = [];
    const nameW = has(r.name);
    if (nameW > 0) {
      s += 0.5 * nameW;
      hits.push(`name "${r.name}"${tag(nameW)}`);
    }
    if (nameW === 0) {
      for (const c of (r.classifier_labels ?? []).map((l) => splitPvLabel(l).condition.replace(/_/g, " ").trim())) {
        const w = c ? has(c) : 0;
        if (w > 0) {
          s += 0.3 * w;
          hits.push(`label "${c}"${tag(w)}`);
          break;
        }
      }
    }
    const genus = (r.pathogen ?? "").split(/\s+/)[0];
    const gw = genus && genus.length >= 4 ? has(genus) : 0;
    if (gw > 0) {
      s += 0.3 * gw;
      hits.push(`pathogen "${genus}"${tag(gw)}`);
    }
    let sym = 0;
    for (const symptom of r.symptoms ?? []) {
      const kw = keywords(symptom);
      const present = kw.filter((k) => (words.get(k) ?? 0) > 0);
      if (kw.length && present.length / kw.length >= 0.5 && sym < 0.3) {
        const w = Math.min(...present.map((k) => words.get(k)!));
        sym += 0.1 * w;
        hits.push(`symptom "${symptom.slice(0, 40)}"${tag(w)}`);
      }
    }
    s += sym;
    const cw = has(r.crop.replace(/_/g, " "));
    if (cw > 0 && s > 0) {
      s += 0.1 * cw;
      hits.push(`crop "${r.crop}"`);
    }
    if (s > 0.1) out.push({ rule: r, score: Math.min(1, Math.round(s * 100) / 100), hits });
  }
  return out.sort((a, b) => b.score - a.score);
}

const DAMAGE = ["disease", "diseased", "blight", "rust", "spot", "spots", "lesion", "lesions", "rot", "mildew", "mold", "mould", "wilt", "wilting", "mosaic", "infection", "infected", "chlorosis", "yellowing", "necrosis", "necrotic", "pest", "pests", "damage", "damaged", "holes"];

/** Says, without negation, that the plant is healthy, and asserts no disease or damage anywhere. */
export function textSaysHealthy(text: string): boolean {
  const clauses = weightedClauses(text);
  if (phraseWeight(clauses, "healthy") < 1 || phraseWeight(clauses, "unhealthy") > 0) return false;
  return DAMAGE.every((d) => phraseWeight(clauses, d) === 0);
}

/** True when `term` is mentioned and asserted (not negated) somewhere in `text`. */
export function assertedMention(text: string, term: string): boolean {
  return phraseWeight(weightedClauses(text), term) > 0;
}

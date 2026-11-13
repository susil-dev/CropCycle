// Telegraph image provider: IMAGE_CAPTIONING_GENERAL describes a photo at a
// public https URL (one live miner, "VisionWire", runs a multimodal model).
// The caption is then matched against the disease rules by the keyword scorer
// in match.ts. Local files cannot be sent: Telegraph takes a URL, not bytes.
//
// What the node accepts (probed 2026-11-12 with free quotes, see
// docs/decisions/monitor.md): the intent has no input or response schema, so
// `{intent, params}` is refused with 400 no_input_schema whatever the params;
// only `{intent, query}` (plain language) is accepted and quoted at $0.01, so
// it is asked with buy()'s `query` option (params stay the ledger/cache key).
// The answer has no published shape (result_shape "raw"), so it is used only
// when buy() marks it trusted (sanity: some caption text must be present), and
// its labels carry keyword-match strength, not a probability.

import { buy } from "../gateway.js";
import type { LoadedImage, VisionHint, VisionProvider, VisionResult } from "./types.js";
import { scoreText, textSaysHealthy } from "./match.js";

export const CAPTION_INTENT = "IMAGE_CAPTIONING_GENERAL";

export function captionQuestion(url: string, crop?: string): string {
  return `Describe the plant${crop ? ` (${crop})` : ""} in this image and any visible disease, pest damage or nutrient deficiency on its leaves: ${url}`;
}

/** Every string inside a raw answer, joined: the caption may sit under any key. */
export function textOf(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join("\n");
  if (v && typeof v === "object") return Object.values(v).map(textOf).filter(Boolean).join("\n");
  return "";
}

export const telegraphProvider: VisionProvider = {
  name: `telegraph:${CAPTION_INTENT}`,
  async available(image: LoadedImage) {
    return image.isUrl && /^https:\/\//i.test(image.source);
  },
  async analyze(image: LoadedImage, hint: VisionHint): Promise<VisionResult> {
    const question = captionQuestion(image.source, hint.crop);
    const b = await buy(CAPTION_INTENT, { image_url: image.source, crop: hint.crop ?? null }, {
      farmId: hint.farmId,
      stage: "monitor",
      query: question,
      retries: 1,
      sanity: (v) => (textOf(v).trim().length >= 10 ? undefined : "no caption text in the answer"),
    });
    const notes: string[] = [];
    if (!b.trusted || (b.mode !== "paid" && b.mode !== "cache")) {
      notes.push(`Telegraph ${CAPTION_INTENT} not used: ${b.note ?? b.mode}`);
      return { labels: [], notes, evidence: [b] };
    }
    const caption = textOf(b.value).slice(0, 2000);
    if (!caption.trim()) {
      notes.push("Telegraph caption came back empty");
      return { labels: [], notes, evidence: [b] };
    }
    const hits = scoreText(caption, hint.rules);
    notes.push(`caption from ${b.miner_name ?? "a Telegraph miner"}; labels are keyword-match strength against the rule database, not probabilities`);
    return {
      labels: hits.map((h) => ({ label: h.rule.id, confidence: h.score })),
      caption,
      healthy: hits.length === 0 && textSaysHealthy(caption) ? true : undefined,
      notes,
      evidence: [b],
    };
  },
};

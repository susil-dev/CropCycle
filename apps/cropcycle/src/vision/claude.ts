// Claude vision provider, used only when a real ANTHROPIC_API_KEY is set.
// UNTESTED: no key was available while this was written (see
// docs/decisions/monitor.md). Plain fetch to the Messages API, no SDK.
// The call goes through buy() with quoteOnly (there is no Telegraph intent for
// it) so it lands in the ledger with the provider named; only the image hash
// and the crop hint are recorded as params, never the image or the key.
//
// The model's answer is one input to the rule-based mapping, not the decision:
// its labels are matched to the rule database like any other provider's.

import { buy } from "../gateway.js";
import { config } from "../config.js";
import type { LoadedImage, VisionHint, VisionProvider, VisionResult } from "./types.js";

export const CLAUDE_MODEL = "claude-opus-5-5";
const API = "https://api.anthropic.com/v1/messages";

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["crop", "growth_stage", "healthy", "diagnoses"],
  properties: {
    crop: { type: ["string", "null"] },
    growth_stage: { type: ["string", "null"] },
    healthy: { type: ["boolean", "null"] },
    diagnoses: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["label", "confidence"], properties: { label: { type: "string" }, confidence: { type: "number" } } },
    },
  },
};

async function callClaude(image: LoadedImage, hint: VisionHint): Promise<Record<string, unknown>> {
  const known = hint.rules.map((r) => `${r.id} (${r.name})`).join("; ");
  const prompt =
    `You are looking at a farmer's photo of a crop${hint.crop ? ` they say is ${hint.crop}` : ""}. ` +
    `Identify the crop and its growth stage if visible, say whether it looks healthy, and list likely diagnoses with a confidence from 0 to 1. ` +
    (known ? `Prefer these rule ids as labels when one fits: ${known}. ` : "") +
    `If the photo does not show enough to tell, say healthy null and give no diagnoses. Do not guess.`;
  const res = await fetch(API, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": config.anthropicKey!,
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "server-side-fallback-2026-07-01",
    },
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: 2000,
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: image.mime, data: image.bytes.toString("base64") } },
            { type: "text", text: prompt },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${body?.error?.message ?? res.statusText}`);
  if (body.stop_reason === "refusal") throw new Error("Claude declined the request");
  const text = (body.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  return JSON.parse(text);
}

export const claudeProvider: VisionProvider = {
  name: "claude",
  async available() {
    return !!config.anthropicKey;
  },
  async analyze(image: LoadedImage, hint: VisionHint): Promise<VisionResult> {
    const b = await buy(
      "PLANT_PHOTO_DIAGNOSIS",
      { image_sha256: image.sha256, crop_hint: hint.crop ?? null },
      {
        farmId: hint.farmId,
        stage: "monitor",
        quoteOnly: true,
        need: ["diagnoses"],
        fallback: { provider: `Anthropic Messages API (${CLAUDE_MODEL})`, url: API, fetch: () => callClaude(image, hint) },
      },
    );
    if (!b.trusted) return { labels: [], notes: [`Claude vision not used: ${b.note ?? b.mode}`], evidence: [b] };
    const v = b.value as { crop?: string | null; growth_stage?: string | null; healthy?: boolean | null; diagnoses?: { label: string; confidence: number }[] };
    return {
      labels: (v.diagnoses ?? []).filter((d) => typeof d.label === "string" && Number.isFinite(d.confidence)).map((d) => ({ label: d.label, confidence: Math.max(0, Math.min(1, d.confidence)) })),
      crop: v.crop ?? undefined,
      growth_stage: v.growth_stage ?? undefined,
      healthy: v.healthy ?? undefined,
      notes: [`Claude (${CLAUDE_MODEL}) vision; its confidences are the model's own estimate, not calibrated`],
      evidence: [b],
    };
  },
};

// Local, offline plant-disease classifier: a 38-class PlantVillage model in
// ONNX, run with onnxruntime-node; sharp decodes and resizes the photo.
// The model is built once by scripts/fetch-model.ts into models/ (git-ignored).
// No outside call is made here, so nothing goes through buy(); the model name
// and version go into the notes instead.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { appRoot } from "../config.js";
import type { LoadedImage, VisionHint, VisionProvider, VisionResult } from "./types.js";

export const MODEL_DIR = resolve(appRoot, process.env.CROPCYCLE_MODEL_DIR || "models/plantvillage-mnv3l");

interface Loaded {
  session: import("onnxruntime-node").InferenceSession;
  ort: typeof import("onnxruntime-node");
  labels: string[];
  card: { name?: string; version?: string; heldout_top1?: number; [k: string]: unknown };
}

let loading: Promise<Loaded> | undefined;

function modelFiles() {
  return { onnx: resolve(MODEL_DIR, "model.onnx"), labels: resolve(MODEL_DIR, "labels.json"), card: resolve(MODEL_DIR, "model_card.json") };
}

export function modelPresent(): boolean {
  const f = modelFiles();
  return existsSync(f.onnx) && existsSync(f.labels);
}

async function load(): Promise<Loaded> {
  return (loading ??= (async () => {
    const f = modelFiles();
    const ort = await import("onnxruntime-node");
    const session = await ort.InferenceSession.create(f.onnx, { graphOptimizationLevel: "all" });
    const labels = JSON.parse(readFileSync(f.labels, "utf8")) as string[];
    const card = existsSync(f.card) ? JSON.parse(readFileSync(f.card, "utf8")) : {};
    return { session, ort, labels, card };
  })().catch((e) => {
    loading = undefined;
    throw e;
  }));
}

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/**
 * Same preprocessing as training (torchvision Resize(256) + CenterCrop(224) +
 * ImageNet normalisation), done with sharp: honour EXIF rotation, scale the
 * shorter side to 256, cut the centre 224 x 224, then CHW float32.
 */
export async function preprocess(bytes: Buffer): Promise<Float32Array> {
  const sharp = (await import("sharp")).default;
  const img = sharp(bytes, { failOn: "error" }).rotate().removeAlpha().toColourspace("srgb");
  const meta = await img.metadata();
  const w0 = meta.autoOrient?.width ?? meta.width ?? 256;
  const h0 = meta.autoOrient?.height ?? meta.height ?? 256;
  const scale = 256 / Math.min(w0, h0);
  const w = Math.max(224, Math.round(w0 * scale));
  const h = Math.max(224, Math.round(h0 * scale));
  const { data } = await img
    .resize(w, h, { kernel: "linear", fit: "fill" })
    .extract({ left: Math.floor((w - 224) / 2), top: Math.floor((h - 224) / 2), width: 224, height: 224 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const out = new Float32Array(3 * 224 * 224);
  const plane = 224 * 224;
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) out[c * plane + i] = (data[i * 3 + c] / 255 - MEAN[c]) / STD[c];
  }
  return out;
}

/** Full probability vector over the model's labels, best first. */
export async function classify(bytes: Buffer): Promise<{ label: string; confidence: number }[]> {
  const m = await load();
  const input = new m.ort.Tensor("float32", await preprocess(bytes), [1, 3, 224, 224]);
  const res = await m.session.run({ input });
  const probs = res.probs.data as Float32Array;
  return m.labels.map((label, i) => ({ label, confidence: probs[i] })).sort((a, b) => b.confidence - a.confidence);
}

export async function modelInfo(): Promise<string> {
  const m = await load();
  return `${m.card.name ?? "plantvillage model"} v${m.card.version ?? "?"} (${m.labels.length} PlantVillage classes${m.card.heldout_top1 != null ? `, held-out top-1 ${m.card.heldout_top1} on lab photos` : ""})`;
}

export const localProvider: VisionProvider = {
  name: "local:plantvillage-mnv3l",
  async available() {
    return modelPresent();
  },
  async analyze(image: LoadedImage, _hint: VisionHint): Promise<VisionResult> {
    const ranked = await classify(image.bytes);
    return {
      labels: ranked.map((r) => ({ label: r.label, confidence: round4(r.confidence) })),
      notes: [`local classifier ${await modelInfo()}, run offline with onnxruntime-node`],
      evidence: [],
    };
  },
};

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

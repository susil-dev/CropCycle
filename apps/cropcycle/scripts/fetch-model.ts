// Builds (or downloads) the local plant-disease classifier into models/.
//
// No ready-made ONNX PlantVillage model could be fetched from this project's
// network (huggingface.co is behind a TLS-intercepting proxy here), so the
// model is built from public parts, reproducibly, on CPU in about an hour (12 cores):
//   - MobileNetV3-Large ImageNet weights from torchvision (BSD-3, download.pytorch.org)
//   - PlantVillage colour images from github.com/spMohanty/PlantVillage-Dataset
//   - a new 38-class linear head trained on frozen features, exported to ONNX
//
// Usage:
//   npx tsx scripts/fetch-model.ts            build unless models/plantvillage-mnv3l/ exists
//   npx tsx scripts/fetch-model.ts --force    rebuild
//   CROPCYCLE_MODEL_BASE_URL=https://host/dir npx tsx scripts/fetch-model.ts
//       download model.onnx, labels.json, model_card.json from a mirror instead
//       (set CROPCYCLE_MODEL_SHA256 to check model.onnx)
// Needs for a build: python3 (3.10+), git, ~2.5 GB free disk (images + venv).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(app, "models/plantvillage-mnv3l");
const work = resolve(app, process.env.CROPCYCLE_MODEL_WORKDIR || "models/.build");
const force = process.argv.includes("--force");

if (existsSync(resolve(out, "model.onnx")) && !force) {
  console.log(`model already present in ${out} (use --force to rebuild)`);
  process.exit(0);
}
mkdirSync(out, { recursive: true });

const mirror = process.env.CROPCYCLE_MODEL_BASE_URL;
if (mirror) {
  for (const f of ["model.onnx", "labels.json", "model_card.json"]) {
    const res = await fetch(`${mirror.replace(/\/$/, "")}/${f}`);
    if (!res.ok) throw new Error(`${f}: ${res.status} ${res.statusText}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (f === "model.onnx" && process.env.CROPCYCLE_MODEL_SHA256) {
      const h = createHash("sha256").update(buf).digest("hex");
      if (h !== process.env.CROPCYCLE_MODEL_SHA256) throw new Error(`model.onnx sha256 ${h} does not match CROPCYCLE_MODEL_SHA256`);
    }
    writeFileSync(resolve(out, f), buf);
    console.log(`downloaded ${f} (${buf.length} bytes)`);
  }
  process.exit(0);
}

function run(cmd: string, args: string[], cwd = work) {
  console.log(`$ ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...extraEnv } });
  if (r.status !== 0) throw new Error(`${cmd} exited with ${r.status}`);
}
let extraEnv: Record<string, string> = {};

mkdirSync(work, { recursive: true });
const py = process.env.PYTHON || "python3";
const venvPy = resolve(work, "venv/bin/python");
if (!existsSync(venvPy)) {
  run(py, ["-m", "venv", "venv"]);
  run(venvPy, ["-m", "pip", "install", "-q", "--upgrade", "pip"]);
  run(venvPy, ["-m", "pip", "install", "-q", "torch", "torchvision", "--index-url", "https://download.pytorch.org/whl/cpu"]);
  run(venvPy, ["-m", "pip", "install", "-q", "onnx", "onnxscript", "pillow", "numpy"]);
}
const repo = resolve(work, "PlantVillage-Dataset");
if (!existsSync(resolve(repo, "raw/color"))) {
  run("git", ["clone", "-q", "--filter=blob:none", "--no-checkout", "--depth", "1", "https://github.com/spMohanty/PlantVillage-Dataset", repo]);
  run("git", ["sparse-checkout", "set", "--no-cone", "raw/color/*", "leaf_grouping/*"], repo);
  run("git", ["checkout", "-q", "master"], repo);
}

// The fixture photos in test/fixtures/photos are held out of training.
const sources = JSON.parse(readFileSync(resolve(app, "test/fixtures/photos/SOURCES.json"), "utf8")) as { file: string }[];
extraEnv = { HOLDOUT_FILES: sources.map((s) => s.file).join("|") };
const script = resolve(work, "train_plantvillage.py");
writeFileSync(script, trainPy());
run(venvPy, ["-I", script, repo, out, "300", "100"]);
console.log(`done: ${out}. You may delete ${work} (about 2.5 GB).`);

// The training script, kept here so the build is one command.
function trainPy(): string {
  return String.raw`# Builds CropCycle's local plant-disease classifier.
# MobileNetV3-Large (ImageNet weights, torchvision, BSD-3) as a frozen feature
# extractor + a new 38-class linear head trained on PlantVillage colour images.
# The split is by leaf (leaf_grouping/leaf-map.json), so photos of the same leaf
# never sit on both sides. Exports one ONNX file: input [N,3,224,224] float32
# (ImageNet-normalised RGB), output "probs" [N,38].
#
# usage: python train_plantvillage.py <PlantVillage repo dir> <out dir> [train_per_class] [test_per_class]
import hashlib, json, os, random, sys, time

import torch, torchvision
from PIL import Image

repo, out = sys.argv[1], sys.argv[2]
TRAIN_PER_CLASS = int(sys.argv[3]) if len(sys.argv) > 3 else 300
TEST_PER_CLASS = int(sys.argv[4]) if len(sys.argv) > 4 else 100
HOLDOUT = set(os.environ.get("HOLDOUT_FILES", "").split("|")) - {""}
torch.manual_seed(0); random.seed(0)
torch.set_num_threads(os.cpu_count() or 4)

color = os.path.join(repo, "raw", "color")
classes = sorted(d for d in os.listdir(color) if os.path.isdir(os.path.join(color, d)))
assert len(classes) == 38, len(classes)
leafmap = json.load(open(os.path.join(repo, "leaf_grouping", "leaf-map.json")))

def group_of(cls, fname):
    stem = fname.rsplit(".", 1)[0]
    key = stem.split("___")[-1].lower()
    g = leafmap.get(key)
    return g[0] if g else cls + ":::" + stem

def is_test(group):
    return int(hashlib.sha1(group.encode()).hexdigest(), 16) % 100 < 15  # 15 % of leaves held out

train, test = [], []
for ci, c in enumerate(classes):
    files = sorted(os.listdir(os.path.join(color, c)))
    tr, te = [], []
    for f in files:
        p = os.path.join(color, c, f)
        if f in HOLDOUT:
            continue
        (te if is_test(group_of(c, f)) else tr).append((p, ci))
    random.shuffle(tr); random.shuffle(te)
    train += tr[:TRAIN_PER_CLASS]; test += te[:TEST_PER_CLASS]
print(f"{len(classes)} classes, {len(train)} train, {len(test)} test images", flush=True)

weights = torchvision.models.MobileNet_V3_Large_Weights.IMAGENET1K_V2
net = torchvision.models.mobilenet_v3_large(weights=weights).eval()
# penultimate 1280-d features: features -> avgpool -> classifier[0:3] (Linear, Hardswish, Dropout)
backbone = torch.nn.Sequential(net.features, net.avgpool, torch.nn.Flatten(1), *list(net.classifier.children())[:3]).eval()
tf = torchvision.transforms.Compose([
    torchvision.transforms.Resize(256),
    torchvision.transforms.CenterCrop(224),
    torchvision.transforms.ToTensor(),
    torchvision.transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225]),
])

def feats(items, flip=False):
    xs, ys = [], []
    t0 = time.time()
    with torch.inference_mode():
        for i in range(0, len(items), 64):
            batch = items[i:i + 64]
            imgs = torch.stack([tf(Image.open(p).convert("RGB")) for p, _ in batch])
            xs.append(backbone(imgs))
            if flip:
                xs.append(backbone(torch.flip(imgs, dims=[3])))
            ys += [y for _, y in batch] * (2 if flip else 1)
            if i % 1280 == 0:
                print(f"  {i}/{len(items)} {time.time() - t0:.0f}s", flush=True)
    return torch.cat(xs), torch.tensor(ys)

Xtr, ytr = feats(train, flip=True)
Xte, yte = feats(test)

head = torch.nn.Linear(1280, len(classes))
opt = torch.optim.AdamW(head.parameters(), lr=1e-3, weight_decay=1e-2)
for epoch in range(300):
    perm = torch.randperm(len(Xtr))
    for i in range(0, len(Xtr), 512):
        idx = perm[i:i + 512]
        loss = torch.nn.functional.cross_entropy(head(Xtr[idx]), ytr[idx], label_smoothing=0.05)
        opt.zero_grad(); loss.backward(); opt.step()
    if epoch % 50 == 49:
        with torch.no_grad():
            acc = (head(Xte).argmax(1) == yte).float().mean().item()
        print(f"epoch {epoch + 1} loss {loss.item():.3f} held-out acc {acc:.4f}", flush=True)

with torch.no_grad():
    probs = head(Xte).softmax(1)
    pred = probs.argmax(1)
    acc = (pred == yte).float().mean().item()
    conf = probs.max(1).values
    hi = conf >= 0.5
    acc_hi = (pred[hi] == yte[hi]).float().mean().item() if hi.any() else 0.0
    per_class = {classes[c]: round((pred[yte == c] == c).float().mean().item(), 4) for c in range(len(classes)) if (yte == c).any()}

class Full(torch.nn.Module):
    def __init__(self):
        super().__init__(); self.b = backbone; self.h = head
    def forward(self, x):
        return torch.softmax(self.h(self.b(x)), dim=1)

full = Full().eval()
os.makedirs(out, exist_ok=True)
onnx_path = os.path.join(out, "model.onnx")
torch.onnx.export(full, torch.randn(1, 3, 224, 224), onnx_path, input_names=["input"], output_names=["probs"],
                  dynamic_axes={"input": {0: "n"}, "probs": {0: "n"}}, opset_version=17, dynamo=False)
json.dump(classes, open(os.path.join(out, "labels.json"), "w"), indent=1)
card = {
    "name": "cropcycle-plantvillage-mnv3l",
    "version": "1.0.0",
    "architecture": "MobileNetV3-Large (torchvision IMAGENET1K_V2, frozen) + linear head 1280->38",
    "input": {"name": "input", "shape": [None, 3, 224, 224], "preprocess": "RGB, resize shorter side to 256 (bilinear), centre crop 224, /255, ImageNet mean/std"},
    "output": {"name": "probs", "shape": [None, 38], "softmax": True},
    "train_images": len(train) * 2, "train_note": "each training image used plain and horizontally flipped",
    "test_images": len(test), "split": "by leaf id (leaf_grouping/leaf-map.json), 15 % of leaves held out",
    "heldout_top1": round(acc, 4), "heldout_top1_at_conf_ge_0.5": round(acc_hi, 4), "heldout_share_conf_ge_0.5": round(hi.float().mean().item(), 4),
    "per_class_top1": per_class,
    "torch": torch.__version__, "torchvision": torchvision.__version__,
    "data": "PlantVillage colour images, github.com/spMohanty/PlantVillage-Dataset (Hughes & Salathe 2015; Mohanty et al. 2016)",
    "excluded_files": sorted(HOLDOUT),
}
json.dump(card, open(os.path.join(out, "model_card.json"), "w"), indent=1)
print(json.dumps({k: card[k] for k in ["heldout_top1", "heldout_top1_at_conf_ge_0.5", "heldout_share_conf_ge_0.5", "test_images"]}))
print("wrote", onnx_path, os.path.getsize(onnx_path))
`;
}

// Runs the plan stage for three test farms and prints the top results.
// Use a throwaway DB: CROPCYCLE_DB=data/try.db npx tsx scripts/try-plan.ts [crops.json]
// An optional crop file path overrides src/data/crops.json.

import { readFileSync } from "node:fs";
import { addFarm } from "../src/db.js";
import { runPlan } from "../src/stages/plan.js";
import type { CropRule } from "../src/types.js";

const cropFile = process.argv[2];
const crops = cropFile ? (JSON.parse(readFileSync(cropFile, "utf8")) as CropRule[]) : undefined;
const full = process.argv.includes("--full");

const farms = [
  { name: "Ludhiana test", location: "Ludhiana, Punjab, India", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 2, port: "Mundra", previous_crop: "rice" },
  { name: "Ames test", location: "Ames, Iowa, USA", lat: 42.03, lon: -93.62, country: "US", currency: "USD", area_ha: 50, port: "New Orleans", previous_crop: "maize" },
  { name: "Nakuru test", location: "Nakuru, Kenya", lat: -0.3, lon: 36.08, country: "KE", currency: "KES", area_ha: 2, port: "Mombasa", previous_crop: "maize" },
  { name: "Hays test", location: "Hays, Kansas, USA", lat: 38.88, lon: -99.33, country: "US", currency: "USD", area_ha: 200, port: "Houston", previous_crop: "sorghum", irrigated: false },
  { name: "Sorriso test", location: "Sorriso, Mato Grosso, Brazil", lat: -12.55, lon: -55.72, country: "BR", currency: "BRL", area_ha: 500, port: "Santos", previous_crop: "soybean", irrigated: false },
  { name: "Sorriso2 test", location: "Sorriso, Mato Grosso, Brazil", lat: -12.55, lon: -55.72, country: "BR", currency: "BRL", area_ha: 500, port: "Santos", previous_crop: "maize", irrigated: false },
  { name: "Ocean test", location: "Pacific Ocean", lat: 0, lon: -140, country: "XX", currency: "USD", area_ha: 1 },
  { name: "Polder test", location: "Flevoland, Netherlands", lat: 52.5, lon: 5.5, country: "NL", currency: "EUR", area_ha: 50, port: "Rotterdam" },
  { name: "CanTho test", location: "Can Tho, Vietnam", lat: 10.03, lon: 105.78, country: "VN", currency: "VND", area_ha: 1, port: "Ho Chi Minh City" },
  { name: "Lake test", location: "Lake Victoria", lat: -1.0, lon: 33.0, country: "TZ", currency: "TZS", area_ha: 1 },
  { name: "Delta test", location: "Barisal, Bangladesh", lat: 22.7, lon: 90.37, country: "BD", currency: "BDT", area_ha: 1, port: "Chittagong", previous_crop: "rice" },
];

// Ludhiana is also run as irrigated (Punjab's rabi crops are almost all
// irrigated) and Hays is also run for a 1 October sowing (the winter-wheat window).
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const runs = [
  ...farms.map((f) => ({ f, irrigated: undefined as boolean | undefined, start: undefined as string | undefined })),
  { f: farms[0], irrigated: true, start: undefined },
  { f: farms[3], irrigated: undefined, start: "2027-10-01" },
  { f: farms[1], irrigated: undefined, start: "2027-04-25" },
  { f: farms.find((x) => x.name.startsWith("Sorriso2"))!, irrigated: undefined, start: "2027-10-15" },
  { f: farms[2], irrigated: undefined, start: "2027-03-25" },
  { f: farms.find((x) => x.name.startsWith("CanTho"))!, irrigated: undefined, start: "2027-07-01" },
].filter((r) => !only || only.some((o) => r.f.name.toLowerCase().startsWith(o.toLowerCase())));
const ids = new Map<string, number>();
for (const { f, irrigated, start } of runs) {
  const id = ids.get(f.name) ?? addFarm(f).id;
  ids.set(f.name, id);
  const t0 = Date.now();
  const r = await runPlan(id, { crops, irrigated, season_start: start, explain: false });
  console.log(`\n===== ${f.location}${irrigated ? " [irrigated]" : ""}${start ? ` [start ${start}]` : ""} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  console.log("conditions:", JSON.stringify(Object.fromEntries(Object.entries(r.conditions).map(([k, v]) => [k, (v as any)?.value ?? v]))));
  console.log("main:");
  for (const c of r.main) console.log(`  ${c.score.toFixed(1).padStart(5)}  ${c.name}  sow ${c.sow_window}  harvest ${c.expected_harvest}${full ? "\n      " + c.factors.map((x) => `${x.factor}=${x.score}x${x.weight}: ${x.why}`).join("\n      ") + "\n      risks: " + c.risks.join(" | ") : ""}`);
  console.log("intermediary:");
  for (const c of r.intermediary) console.log(`  ${c.score.toFixed(1).padStart(5)}  ${c.name}  ${c.sow_window}`);
  console.log("rejected:");
  for (const x of r.rejected) console.log(`  ${x.crop}: ${x.why}`);
  console.log("alerts:", r.alerts);
  console.log("summary:", r.summary);
  console.log("assumptions:", r.assumptions);
  console.log("evidence:", r.evidence.map((b) => `#${b.ask_id} ${b.intent} ${b.mode}${b.trusted ? "" : " (untrusted)"}${b.quote_usd != null ? ` quote $${b.quote_usd}` : ""}${b.note ? ` - ${b.note.slice(0, 110)}` : ""}`));
}

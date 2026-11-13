// Real run of the Monitor stage against the live node and free APIs, on a
// throwaway database. Usage:
//   CROPCYCLE_DB=data/try-monitor.db npx tsx scripts/try-monitor.ts [crop id]
// then delete data/try-monitor.db*. Prints the daily report twice (the second
// run must reuse today's row) and the photo analysis of each fixture.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { addFarm, db, listAlerts } from "../src/db.js";
import { crops } from "../src/data/index.js";
import { payingStatus } from "../src/gateway.js";
import { addDays } from "../src/engine/gdd.js";
import { analyzePhoto, localDate, runDaily } from "../src/stages/monitor.js";

if (!process.env.CROPCYCLE_DB) {
  console.error("Set CROPCYCLE_DB=data/try-monitor.db so this does not write to the real database.");
  process.exit(1);
}
const here = dirname(fileURLToPath(import.meta.url));
const want = process.argv[2] ?? "wheat";
const crop = crops.find((c) => c.id === want) ?? crops[0];
if (!crop) console.warn("crops.json is empty or missing: running without a crop in the ground");
else if (crop.id !== want) console.warn(`crop "${want}" not in crops.json; using ${crop.id}`);

console.log("paying:", payingStatus());
const today = localDate(75.85);
const farm = addFarm({
  name: "Try monitor",
  location: "Ludhiana, Punjab, India",
  lat: 30.9,
  lon: 75.85,
  country: "IN",
  currency: "INR",
  area_ha: 2,
  current_crop: crop?.id,
  sown_on: crop ? addDays(today, -40) : undefined,
});

for (const run of [1, 2]) {
  const t0 = Date.now();
  const r = await runDaily(farm.id);
  console.log(`\n=== runDaily #${run} (${Date.now() - t0} ms) ===`);
  console.log(JSON.stringify({ date: r.date, weather: r.weather, storm: r.storm, air: r.air, crop_stage: r.crop_stage, alerts: r.alerts, cost_usd: r.cost_usd, notes: (r as any).notes }, null, 1));
  console.log("evidence:");
  for (const e of r.evidence) console.log(`  #${e.ask_id} ${e.intent} mode=${e.mode} trusted=${e.trusted} quote=$${e.quote_usd ?? "-"} ${e.provider ?? e.miner_name ?? ""} ${e.note ? "| " + e.note.slice(0, 140) : ""}`);
}
const rows = db().prepare("SELECT COUNT(*) AS n FROM weather_log WHERE farm_id = ?").get(farm.id) as { n: number };
console.log(`\nweather_log rows: ${rows.n} (sowing day .. today = 41 expected); alerts stored: ${listAlerts(farm.id).length}`);

const dir = resolve(here, "../test/fixtures/photos");
const sources = JSON.parse(readFileSync(resolve(dir, "SOURCES.json"), "utf8")) as { fixture: string; class: string }[];
console.log("\n=== analyzePhoto on fixtures (on a second farm with no crop, since each photo's crop differs) ===");
const photoFarm = addFarm({ name: "Try photos", location: "Ludhiana, Punjab, India", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 1 });
let hits = 0;
for (const f of readdirSync(dir).filter((x) => /\.(jpe?g|png|webp)$/i.test(x))) {
  const r = await analyzePhoto(photoFarm.id, resolve(dir, f));
  const top = r.diagnoses[0];
  const truth = sources.find((s) => s.fixture === f)?.class;
  const ok = !!truth && top?.label === truth;
  if (ok) hits++;
  console.log(`${f}: provider=${r.provider} top=${top?.label ?? "-"} conf=${top?.confidence ?? "-"} healthy=${r.healthy} remedy=${r.remedies ? "yes" : "no"} truth=${truth ?? "?"} ${ok ? "HIT" : "MISS"}`);
  for (const n of r.notes.slice(0, 3)) console.log("   -", n.slice(0, 220));
}
console.log(`\nfixture accuracy: ${hits}/${sources.length}`);

// Same photo with the farm's crop as the hint: a crop the model may not cover.
if (crop) {
  const r = await analyzePhoto(farm.id, resolve(dir, "corn_common_rust.jpg"));
  console.log(`\nwith farm crop ${crop.id} as hint: provider=${r.provider} healthy=${r.healthy} diagnoses=${r.diagnoses.length}`);
  for (const n of r.notes) console.log("   -", n.slice(0, 260));
}

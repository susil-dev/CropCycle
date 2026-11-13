// Show an intent's evaluation pool and our rows in it (state and reason codes).
//
//   npx tsx scripts/evalpool-status.ts <INTENT> [<INTENT> ...]
//   npx tsx scripts/evalpool-status.ts --all        (every intent we have rows for)

import { poolStatus, myRows, summariseRows } from "../src/evalpool.js";

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("usage: npx tsx scripts/evalpool-status.ts <INTENT>... | --all");
  process.exit(2);
}

let intents = args.filter((a) => !a.startsWith("--"));
if (args.includes("--all")) {
  const all = await myRows();
  intents = [...new Set(all.map((r) => r.intent_id))].sort();
}

for (const intent of intents) {
  const [pool, mine] = await Promise.all([poolStatus(intent), myRows(intent)]);
  console.log(`== ${intent}`);
  console.log(`pool    ${JSON.stringify(pool.by_state)}  submitters ${pool.submitters} (eligible ${pool.eligible_submitters}, needs ${pool.min_submitters})  epoch ${pool.current_epoch}`);
  console.log(`        active snapshot rows ${pool.active_snapshot?.rows ?? "none"}  latest snapshot rows ${pool.snapshot?.rows ?? "none"} (activation epoch ${pool.snapshot?.activation_epoch ?? "-"})`);
  console.log(`ours    ${mine.length} rows  ${JSON.stringify(summariseRows(mine))}`);
  const classes: Record<string, number> = {};
  for (const r of mine) classes[r.provenance_class ?? "?"] = (classes[r.provenance_class ?? "?"] ?? 0) + 1;
  console.log(`        provenance ${JSON.stringify(classes)}`);
}

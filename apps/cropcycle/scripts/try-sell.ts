// Real run of the sell stage against the live node and free APIs, using
// src/data/crops.json and markets.json.
//   CROPCYCLE_DB=data/try-sell.db npx tsx scripts/try-sell.ts <farm> <crop> <quantity_kg> [<farm> <crop> <qty> ...]
// Farms: ludhiana (IN, Mundra), sorriso (BR, Santos), ames (US, New Orleans), nakuru (KE, Mombasa).
// Delete the throwaway DB afterwards.

import { addFarm } from "../src/db.js";
import { crops, markets } from "../src/data/index.js";
import { payingStatus } from "../src/gateway.js";
import { runSell } from "../src/stages/sell.js";
import type { Farm } from "../src/types.js";

const FARMS: Record<string, Omit<Farm, "id" | "created_at">> = {
  ludhiana: { name: "Try-sell Ludhiana", location: "Ludhiana, Punjab, India", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 5, port: "Mundra" },
  sorriso: { name: "Try-sell Sorriso", location: "Sorriso, Mato Grosso, Brazil", lat: -12.55, lon: -55.72, country: "BR", currency: "BRL", area_ha: 1000, port: "Santos" },
  ames: { name: "Try-sell Ames", location: "Ames, Iowa, United States", lat: 42.03, lon: -93.62, country: "US", currency: "USD", area_ha: 200, port: "New Orleans" },
  nakuru: { name: "Try-sell Nakuru", location: "Nakuru, Kenya", lat: -0.3, lon: 36.07, country: "KE", currency: "KES", area_ha: 10, port: "Mombasa" },
};

if (!crops.length || !markets.length) throw new Error(`rule files empty (crops ${crops.length}, markets ${markets.length})`);
const args = process.argv.slice(2);
if (args.length < 3 || args.length % 3) throw new Error("usage: try-sell.ts <farm> <crop> <quantity_kg> [...]");
console.log("paying:", payingStatus());

for (let i = 0; i < args.length; i += 3) {
  const [farmKey, crop, qtyS] = args.slice(i, i + 3);
  const spec = FARMS[farmKey];
  if (!spec) throw new Error(`unknown farm preset ${farmKey}`);
  const farm = addFarm(spec);
  const ccy = farm.currency;
  console.log(`\n================ ${farmKey}: ${crop}, ${Number(qtyS).toLocaleString()} kg ================`);
  const t0 = Date.now();
  try {
    const r = await runSell(farm.id, { crop, quantity_kg: Number(qtyS) });
    console.log(`(${((Date.now() - t0) / 1000).toFixed(1)} s, ${r.evidence.length} asks, cost $${r.cost_usd})`);
    console.log(`domestic: ${r.domestic.price_per_kg_farm_ccy} ${ccy}/kg — ${r.domestic.note}`);
    console.table(
      r.options.map((o) => ({
        market: o.name.includes(o.port) ? o.name : `${o.name} (${o.port})`,
        verdict: o.verdict,
        basis: o.price_basis,
        "price USD/kg": o.price_per_kg_usd,
        "ocean USD/kg": o.freight_per_kg_usd,
        "inland USD/kg": o.inland_per_kg_usd,
        days: o.transit_days,
        [`netback ${ccy}/kg`]: o.netback_per_kg_farm_ccy,
        "netback USD/kg": o.netback_per_kg_usd,
        shelf: o.shelf_life_ok,
      })),
    );
    for (const o of r.options) console.log(`- ${o.name}: ${o.selected_because}`);
    console.log("\nwhy (first option):\n    " + r.options[0]?.why.join("\n    "));
    console.log("\nRECOMMENDATION:", r.recommendation);
    console.log("\nASSUMPTIONS:\n  " + r.assumptions.filter((a) => !a.startsWith("FX:")).join("\n  "));
  } catch (e) {
    console.log("FAILED:", (e as Error).message);
  }
}

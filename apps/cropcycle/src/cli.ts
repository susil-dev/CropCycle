// CropCycle command line. `npm run cc -- help` lists the commands.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { appRoot, config } from "./config.js";
import { isCountryCode, isCurrencyCode, isRealDate, sowingDateProblem, todayUtc } from "./dates.js";
import { addFarm, db, getFarm, listAlerts, listFarms, updateFarm } from "./db.js";
import { payingStatus, telegraph } from "./gateway.js";
import type { Farm } from "./types.js";

const HELP = `CropCycle: plan, monitor and sell a crop with intelligence bought from Telegraph

Farms
  farm add <name> <lat> <lon> <country ISO2> <currency> [--location "Place, Country"] [--area <ha>] [--port <name>] [--previous <crop>] [--irrigated yes|no]
  farm demo                      add the three demo farms (Punjab, Iowa, Nakuru)
  farm list
  farm sow <farmId> <crop> [YYYY-MM-DD]   record what is in the ground (default: today)

Stages
  plan <farmId> [--start YYYY-MM-DD]      recommend main and intermediary crops
  daily [farmId]                          the once-a-day job (all farms if no id)
  photo <farmId> <image path or URL> [--crop <crop>]   diagnose a crop photo
  sell <farmId> <crop> <quantity kg>      rank export markets by net price
  cycle <farmId>                          plan -> sow the top crop -> daily -> sell, end to end

Evidence
  ledger [--paid] [--limit N]    every request made: intent, mode, cost, receipt
  evidence [file]                export the ledger and receipts as JSON (default evidence/ledger-<time>.json, never overwritten)
  alerts <farmId>

Telegraph and wallet (Ethereum Sepolia testnet)
  intents [word]                 list live intents
  intent <INTENT>                show an intent's request and response schema
  quote <INTENT> '<params json>' free price quote; also validates the params
  wallet new | status | mint <usdc> | deposit <usdc>

Add --json to plan, daily, photo and sell for the full report.`;

const args = process.argv.slice(2);
const flags: Record<string, string | true> = {};
const pos: string[] = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  if (a.startsWith("--")) {
    const next = args[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[a.slice(2)] = next;
      i++;
    } else flags[a.slice(2)] = true;
  } else pos.push(a);
}
const [cmd, ...rest] = pos;

try {
  await main();
} catch (e) {
  console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}

async function main() {
  switch (cmd) {
    case undefined:
    case "help":
      console.log(HELP);
      return;

    case "farm":
      return farmCmd();

    case "plan": {
      const farm = needFarm(rest[0]);
      if (flags.start !== undefined && !isRealDate(flags.start)) throw new Error(`--start "${String(flags.start)}" is not a real calendar date; use YYYY-MM-DD`);
      const { runPlan } = await import("./stages/plan.js");
      const r = await runPlan(farm.id, { season_start: str(flags.start) });
      if (flags.json) return out(r);
      console.log(`Plan for ${farm.name} (${farm.location}), generated ${r.generated_at}\n`);
      console.log(r.summary + "\n");
      console.log("Main crops");
      for (const c of r.main) console.log(`  ${c.score.toFixed(0).padStart(3)}  ${c.name.padEnd(26)} sow ${c.sow_window}; harvest ${c.expected_harvest}${c.risks.length ? `; risks: ${c.risks.join("; ")}` : ""}`);
      if (r.intermediary.length) {
        console.log("\nIntermediary crops (with or between the top crop)");
        for (const c of r.intermediary) console.log(`  ${c.score.toFixed(0).padStart(3)}  ${c.name}`);
      }
      if (r.alerts.length) console.log("\nAlerts\n" + r.alerts.map((a) => `  - ${a}`).join("\n"));
      console.log("\nAssumptions\n" + r.assumptions.map((a) => `  - ${a}`).join("\n"));
      printEvidence(r.evidence, r.cost_usd);
      return;
    }

    case "daily": {
      const { runDaily } = await import("./stages/monitor.js");
      const farms = rest[0] ? [needFarm(rest[0])] : listFarms();
      if (!farms.length) throw new Error("no farms yet: npm run cc -- farm demo");
      for (const farm of farms) {
        const r = await runDaily(farm.id);
        if (flags.json) {
          out(r);
          continue;
        }
        console.log(`\nDaily record for ${farm.name}, ${r.date}`);
        console.log(`  weather  ${JSON.stringify(r.weather)}`);
        console.log(`  storm    ${JSON.stringify(r.storm)}`);
        console.log(`  air      ${JSON.stringify(r.air)}`);
        if (r.crop_stage) {
          const s = r.crop_stage;
          console.log(`  crop     ${s.crop}: day ${s.days_since_sowing}, ${s.gdd_accumulated.toFixed(0)} of ${s.gdd_to_maturity} degree days, stage "${s.stage}"${s.est_harvest ? `, harvest about ${s.est_harvest}` : ""}`);
        }
        for (const a of r.alerts) console.log(`  [${a.level}] ${a.kind}: ${a.message} -> ${a.action}`);
        printEvidence(r.evidence, r.cost_usd);
      }
      return;
    }

    case "photo": {
      const farm = needFarm(rest[0]);
      if (!rest[1]) throw new Error("usage: photo <farmId> <image path or URL>");
      const { analyzePhoto } = await import("./stages/monitor.js");
      const r = await analyzePhoto(farm.id, rest[1], { crop: str(flags.crop) });
      if (flags.json) return out(r);
      console.log(`Photo ${r.image} (provider: ${r.provider})`);
      console.log(`  healthy: ${r.healthy === null ? "unknown" : r.healthy}${r.crop ? `, crop: ${r.crop}` : ""}${r.growth_stage ? `, stage: ${r.growth_stage}` : ""}`);
      for (const d of r.diagnoses) console.log(`  ${(d.confidence * 100).toFixed(0).padStart(3)}%  ${d.name || d.label}${d.rule ? `  [rule ${d.rule}]` : ""}`);
      if (r.remedies) {
        for (const k of ["cultural", "biological", "chemical"] as const) if (r.remedies[k].length) console.log(`  ${k}: ${r.remedies[k].join("; ")}`);
      }
      for (const n of r.notes) console.log(`  note: ${n}`);
      printEvidence(r.evidence, r.cost_usd);
      return;
    }

    case "sell": {
      const farm = needFarm(rest[0]);
      const qty = Number(rest[2]);
      if (!rest[1] || !(qty > 0)) throw new Error("usage: sell <farmId> <crop> <quantity kg>");
      const { runSell } = await import("./stages/sell.js");
      const r = await runSell(farm.id, { crop: rest[1], quantity_kg: qty });
      if (flags.json) return out(r);
      printSell(farm, r);
      return;
    }

    case "cycle": {
      const farm = needFarm(rest[0]);
      const { runPlan } = await import("./stages/plan.js");
      const { runDaily } = await import("./stages/monitor.js");
      const { runSell } = await import("./stages/sell.js");
      console.log(`1/4 plan for ${farm.name}`);
      const plan = await runPlan(farm.id);
      const top = plan.main[0];
      if (!top) {
        console.log(plan.summary);
        console.log("No crop is suitable to sow now, so the cycle stops here.");
        return;
      }
      console.log(`    top crop: ${top.name} (score ${top.score.toFixed(0)}); paid $${plan.cost_usd}`);
      // Follow the plan's own advice: sow only when its window has opened,
      // using the farm's local date (the one the daily record is kept under).
      const { farmLocalDate } = await import("./stages/monitor.js");
      const today = farmLocalDate(farm);
      const windowStart = /^(\d{4}-\d{2}-\d{2})/.exec(top.sow_window)?.[1];
      if (windowStart && windowStart > today) {
        console.log(`    The plan's sowing window for ${top.name} opens on ${windowStart} (${top.sow_window}), so nothing is sown today.`);
        console.log(`    When it opens: npm run cc -- farm sow ${farm.id} ${top.crop} ${windowStart}, then: npm run cc -- daily ${farm.id}`);
        return;
      }
      console.log(`2/4 sow ${top.crop} on ${today} (sowing window: ${top.sow_window})`);
      updateFarm(farm.id, { previous_crop: farm.current_crop ?? farm.previous_crop, current_crop: top.crop, sown_on: today });
      console.log("3/4 daily record");
      const daily = await runDaily(farm.id);
      console.log(`    ${daily.alerts.length} alert(s); paid $${daily.cost_usd}`);
      // Expected harvest = area x the crop's typical yield from the rule database (override with --yield t/ha).
      const { cropById } = await import("./data/index.js");
      const yieldTHa = flags.yield ? Number(flags.yield) : (cropById(top.crop)?.typical_yield_t_ha ?? 3);
      const qty = Math.round((farm.area_ha || 1) * 1000 * yieldTHa);
      console.log(`4/4 sell ${qty} kg of ${top.crop} (${farm.area_ha} ha x ${yieldTHa} t/ha typical yield)`);
      const sell = await runSell(farm.id, { crop: top.crop, quantity_kg: qty });
      console.log(`    ${sell.recommendation}; paid $${sell.cost_usd}`);
      const s = payingStatus();
      console.log(`\nTotal paid to Telegraph this run: $${s.spentUsd} (cap $${s.capUsd}). See: npm run cc -- ledger`);
      return;
    }

    case "ledger": {
      const limit = Number(flags.limit || 40);
      const rows = db()
        .prepare(`SELECT * FROM asks ${flags.paid ? "WHERE mode = 'paid'" : ""} ORDER BY id DESC LIMIT ?`)
        .all(limit) as any[];
      for (const r of rows.reverse()) {
        const who = r.mode === "paid" || r.mode === "cache" ? `${r.miner_name || r.miner_id || "?"} ${r.rail || ""} receipt ${short(r.receipt_hash)}` : r.provider || "";
        console.log(`#${String(r.id).padEnd(4)} ${r.at}  ${r.stage.padEnd(7)} ${r.intent.padEnd(36)} ${r.mode.padEnd(11)} ${r.trusted ? "trusted  " : "untrusted"} $${Number(r.cost_usd).toFixed(4)}  ${who}${r.note ? `  (${clip(String(r.note), 90)})` : ""}`);
      }
      const t = db().prepare("SELECT mode, COUNT(*) n, SUM(cost_usd) usd FROM asks GROUP BY mode").all() as any[];
      console.log("\n" + t.map((x) => `${x.mode}: ${x.n} ($${Number(x.usd).toFixed(4)})`).join("   "));
      return;
    }

    case "evidence": {
      const file = resolve(appRoot, rest[0] || `evidence/ledger-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
      const rows = (db().prepare("SELECT * FROM asks ORDER BY id").all() as any[]).map((r) => ({
        ...r,
        params: JSON.parse(r.params),
        value: JSON.parse(r.value),
        field_status: r.field_status ? JSON.parse(r.field_status) : null,
        receipt: r.receipt ? JSON.parse(r.receipt) : null,
      }));
      const paid = rows.filter((r) => r.mode === "paid");
      const body = {
        exported_at: new Date().toISOString(),
        node: config.nodeUrl,
        chain_id: config.chainId,
        wallet: payingStatus().address,
        totals: { requests: rows.length, paid: paid.length, paid_trusted: paid.filter((r) => r.trusted).length, spent_usd: Math.round(paid.reduce((s, r) => s + r.cost_usd, 0) * 1e6) / 1e6 },
        how_to_verify: "For a paid row: GET <node>/engine/v1/signal/<signal_hash> returns the data behind the call; receipt_hash identifies the billed delivery; GET <node>/v1/blocks/<epoch_id>/deliveries/<receipt_hash> returns its Merkle proof once the epoch is settled.",
        asks: rows,
      };
      const { mkdirSync } = await import("node:fs");
      mkdirSync(resolve(file, ".."), { recursive: true });
      writeFileSync(file, JSON.stringify(body, null, 1));
      console.log(`wrote ${file}: ${rows.length} requests, ${paid.length} paid, $${body.totals.spent_usd}`);
      return;
    }

    case "alerts": {
      const farm = needFarm(rest[0]);
      for (const a of listAlerts(farm.id).reverse()) console.log(`${a.at}  [${a.level}] ${a.kind}: ${a.message}${a.action ? ` -> ${a.action}` : ""}`);
      return;
    }

    case "intents": {
      const word = (rest[0] || "").toLowerCase();
      const all = await telegraph().listIntents();
      for (const i of all.filter((x) => !word || x.intent_id.toLowerCase().includes(word) || x.description.toLowerCase().includes(word)))
        console.log(`${i.intent_id.padEnd(40)} ${String(i.miner_count).padStart(3)} miners  ${i.description.slice(0, 90)}`);
      return;
    }

    case "intent":
      return out(await telegraph().getIntent(need(rest[0], "usage: intent <INTENT>")));

    case "quote": {
      const q = await telegraph().quote({ intent: need(rest[0], "usage: quote <INTENT> '<params json>'"), params: JSON.parse(rest[1] || "{}") });
      console.log(`$${q.priceUsd} (${q.schemes.join(", ")})`);
      return;
    }

    case "wallet":
      return walletCmd();

    default:
      throw new Error(`unknown command "${cmd}". Try: npm run cc -- help`);
  }
}

async function farmCmd() {
  const [sub, ...a] = rest;
  if (sub === "list" || !sub) {
    for (const f of listFarms())
      console.log(`#${f.id}  ${f.name}  ${f.location}  (${f.lat}, ${f.lon})  ${f.country}/${f.currency}  ${f.area_ha} ha  port ${f.port || "-"}  crop ${f.current_crop ? `${f.current_crop} sown ${f.sown_on}` : "-"}  previous ${f.previous_crop || "-"}  ${f.irrigated === true ? "irrigated" : f.irrigated === false ? "rain-fed" : "irrigation not set"}`);
    return;
  }
  if (sub === "demo") {
    const demo: Omit<Farm, "id" | "created_at">[] = [
      { name: "Punjab wheat belt", location: "Ludhiana, Punjab, India", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 4, port: "Mundra", previous_crop: "rice", irrigated: true },
      { name: "Iowa corn belt", location: "Ames, Iowa, USA", lat: 42.03, lon: -93.62, country: "US", currency: "USD", area_ha: 120, port: "New Orleans", previous_crop: "maize", irrigated: false },
      { name: "Rift Valley highlands", location: "Nakuru, Kenya", lat: -0.3, lon: 36.08, country: "KE", currency: "KES", area_ha: 2, port: "Mombasa", previous_crop: "maize", irrigated: false },
    ];
    const have = new Set(listFarms().map((f) => f.name));
    for (const d of demo) if (!have.has(d.name)) console.log(`added #${addFarm(d).id} ${d.name}`);
    return;
  }
  if (sub === "add") {
    const [name, lat, lon, country, currency] = a;
    // Plain decimals only: Number("0x10") is 16 and Number("1e1") is 10.
    const decimal = /^-?\d+(\.\d+)?$/;
    if (!name || !decimal.test(lat ?? "") || !decimal.test(lon ?? "") || !country || !currency) throw new Error('usage: farm add <name> <lat> <lon> <country ISO2> <currency> [--location "Place, Country"] (lat and lon as plain decimals, e.g. -1.29 36.82)');
    if (Math.abs(Number(lat)) > 90 || Math.abs(Number(lon)) > 180) throw new Error("latitude must be -90..90 and longitude -180..180");
    if (!isCountryCode(country)) throw new Error(`country "${country}" is not a 2-letter ISO country code, e.g. IN`);
    if (!isCurrencyCode(currency)) throw new Error(`currency "${currency}" is not a 3-letter ISO currency code, e.g. INR`);
    if (flags.area !== undefined && !(Number(flags.area) > 0)) throw new Error("--area must be a positive number of hectares");
    if (flags.previous !== undefined) {
      const { cropById } = await import("./data/index.js");
      if (!cropById(String(flags.previous))) throw new Error(`unknown --previous crop "${String(flags.previous)}"`);
    }
    const f = addFarm({
      name,
      lat: Number(lat),
      lon: Number(lon),
      country: country.toUpperCase(),
      currency: currency.toUpperCase(),
      location: str(flags.location) || `${lat},${lon}`,
      area_ha: Number(flags.area || 1),
      port: str(flags.port),
      previous_crop: str(flags.previous),
      irrigated: flags.irrigated === undefined ? undefined : flags.irrigated === true || /^(y|yes|true|1)$/i.test(String(flags.irrigated)),
    });
    console.log(`added farm #${f.id}`);
    return;
  }
  if (sub === "sow") {
    const farm = needFarm(a[0]);
    const crop = need(a[1], "usage: farm sow <farmId> <crop> [YYYY-MM-DD]");
    const { cropById, crops } = await import("./data/index.js");
    if (!cropById(crop)) throw new Error(`unknown crop "${crop}". Known: ${crops.map((c) => c.id).join(", ")}`);
    const date = a[2] || todayUtc();
    const problem = sowingDateProblem(date);
    if (problem) throw new Error(problem);
    updateFarm(farm.id, { previous_crop: farm.current_crop ?? farm.previous_crop, current_crop: crop, sown_on: date });
    console.log(`farm #${farm.id}: ${crop} sown on ${date}`);
    return;
  }
  throw new Error("usage: farm add | demo | list | sow");
}

async function walletCmd() {
  const w = await import("./wallet.js");
  const [sub, amount] = rest;
  if (sub === "new") {
    const envPath = resolve(appRoot, ".env");
    if (config.privateKey) throw new Error(".env already has a PRIVATE_KEY; delete that line first if you really want a new wallet");
    const { key, address } = w.createWallet();
    const base = existsSync(envPath) ? readFileSync(envPath, "utf8") : readFileSync(resolve(appRoot, ".env.example"), "utf8");
    writeFileSync(envPath, /^PRIVATE_KEY=.*$/m.test(base) ? base.replace(/^PRIVATE_KEY=.*$/m, `PRIVATE_KEY=${key}`) : `${base}\nPRIVATE_KEY=${key}\n`, { mode: 0o600 });
    writeFileSync(resolve(appRoot, "wallet-address.txt"), address + "\n");
    console.log(`New testnet burner wallet written to .env. Address: ${address}`);
    console.log("Next: send it a little Sepolia ETH for gas (any Sepolia faucet), then: npm run cc -- wallet mint 10");
    return;
  }
  if (sub === "status" || !sub) return w.walletStatus();
  if (sub === "mint") return w.mintUsdc(amount || "10");
  if (sub === "deposit") return w.depositEscrow(amount || "2");
  throw new Error("usage: wallet new | status | mint <usdc> | deposit <usdc>");
}

function printSell(farm: Farm, r: import("./types.js").SellReport) {
  console.log(`Selling ${r.quantity_kg} kg of ${r.crop} from ${farm.name}\n`);
  console.log(`  at home: ${r.domestic.price_per_kg_farm_ccy ?? "unknown"} ${farm.currency}/kg  (${r.domestic.note})\n`);
  for (const o of r.options) {
    const n = (v: number | null, d = 2) => (v == null ? "?" : v.toFixed(d));
    console.log(`  [${o.verdict.toUpperCase().padEnd(8)}] ${o.name} via ${o.port}: price $${n(o.price_per_kg_usd, 3)}/kg, freight $${n(o.freight_per_kg_usd, 3)}/kg, ${n(o.transit_days, 0)} days, congestion ${o.congestion ?? "?"} -> net ${n(o.netback_per_kg_farm_ccy)} ${farm.currency}/kg, total ${n(o.total_netback_farm_ccy, 0)} ${farm.currency}`);
    for (const y of o.why) console.log(`      ${y}`);
  }
  console.log(`\n${r.recommendation}`);
  console.log("\nAssumptions\n" + r.assumptions.map((a) => `  - ${a}`).join("\n"));
  printEvidence(r.evidence, r.cost_usd);
}

function printEvidence(ev: import("./types.js").Bought[], cost: number) {
  console.log(`\nEvidence (${ev.length} data points, $${cost} paid to Telegraph)`);
  for (const b of ev) {
    const src = b.mode === "paid" || b.mode === "cache" ? `Telegraph ${b.mode}: ${b.miner_name || b.miner_id || "?"}, receipt ${short(b.receipt_hash)}` : b.mode === "fallback" ? `fallback: ${b.provider}` : "unavailable";
    console.log(`  #${b.ask_id} ${b.intent.padEnd(36)} ${src}${b.note ? `  (${clip(b.note, 80)})` : ""}`);
  }
}

function needFarm(id: string | undefined): Farm {
  const farm = getFarm(Number(id));
  if (!farm) throw new Error(`no farm with id "${id ?? ""}". See: npm run cc -- farm list (or: farm demo)`);
  return farm;
}
function need(v: string | undefined, usage: string): string {
  if (!v) throw new Error(usage);
  return v;
}
function str(v: string | true | undefined): string | undefined {
  return typeof v === "string" ? v : undefined;
}
function short(h?: string | null) {
  return h ? `${h.slice(0, 10)}…` : "-";
}
function out(v: unknown) {
  console.log(JSON.stringify(v, null, 1));
}

/** Shortens a note for a one-line listing at a word boundary, marked with "...". */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 3);
  const space = cut.lastIndexOf(" ");
  return (space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s;,:(]+$/, "") + "...";
}

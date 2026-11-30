#!/usr/bin/env node
// Deterministic miner scorecard for Telegraph H2 apps.
//
// Scores every miner an app depends on against the measurable parts of the
// H2 Miners / Providers rubric (scoring/rubrics/miners.md), using:
//   - the live node: /leaderboard/miners (network quality score and rank)
//     and /api/miners (status, last scored epoch, price, intents served)
//   - the app's own ledger export(s): what each paid answer looked like when
//     the app checked it (trusted or not), and how long it took
//
// It also gives one routing verdict per intent for the app: PAY, PROBE or
// SKIP_PAID (go straight to the free fallback).
//
// No dependencies; Node >= 18 (global fetch). Reads only free discovery routes.
//
// Usage:
//   node scoring/score-miners.mjs --ledger apps/cropcycle/evidence/ledger-paid-2026-11-14.json \
//     [--ledger more.json] [--intents A,B] [--node http://13.237.89.59:7148] [--out scoring/reports/x]
//   node scoring/score-miners.mjs --offline leaderboard.json miners.json --ledger ...   (no network)

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// ---- rubric weights (scoring/rubrics/miners.md) --------------------------
const W = { quality: 35, reliability: 15, coverage: 10, consumption: 10, costLatency: 5 };
const MEASURABLE_MAX = Object.values(W).reduce((a, b) => a + b, 0); // 75; docs 5 + growth 20 are judge-only
const QUALITY_MIN = 24; // track technical minimum
const OBSERVED_MIN_N = 3; // fewer observations than this: do not blend them into quality
const OBSERVED_WEIGHT = 0.3; // share of quality taken from the app's own checks when n >= OBSERVED_MIN_N
const USABLE_FOR_FULL_CONSUMPTION = 5; // usable paid answers consumed by the app for full consumption points
const COVERAGE_FULL_INTENTS = 10; // ranked on this many intents = full breadth points
const PRICE_TARGET_USDC = 10_000; // $0.01 in 6-decimal units, the network's flat ask price
const LAT_GOOD_MS = 3_000, LAT_BAD_MS = 20_000;
// routing verdict thresholds
const PAY_TOP_SCORE = 0.5, PAY_PASS_RATE = 0.6;
const SKIP_TOP_SCORE = 0.25, SKIP_PASS_RATE = 0.3;

const args = parseArgs(process.argv.slice(2));
const nodeUrl = (args.node ?? process.env.TELEGRAPH_NODE_URL ?? "http://13.237.89.59:7148").replace(/\/$/, "");

const [board, miners] = args.offline
  ? [readJson(args.offline[0]), readJson(args.offline[1])]
  : await Promise.all([getJson(`${nodeUrl}/leaderboard/miners`), getJson(`${nodeUrl}/api/miners?status=active`)]);

const epoch = board.epoch;
const byId = new Map(miners.map((m) => [String(m.id), m]));
const bySlug = new Map(miners.map((m) => [m.slug, m]));
const rankedOn = new Map(); // slug -> number of intents it is ranked on
for (const rows of Object.values(board.intents ?? {})) for (const r of rows) rankedOn.set(r.miner_slug, (rankedOn.get(r.miner_slug) ?? 0) + 1);

// ---- ledger observations -------------------------------------------------
const asks = (args.ledger ?? []).flatMap((f) => {
  const d = readJson(f);
  return (Array.isArray(d) ? d : d.asks ?? []).map((a) => ({ ...a, _file: f }));
});
const paid = asks.filter((a) => a.mode === "paid");
const obs = new Map(); // `${intent}|${slug}` -> {n, trusted, answered, ms[]}
for (const a of paid) {
  const slug = byId.get(String(a.miner_id))?.slug ?? `id:${a.miner_id}`;
  const k = `${a.intent}|${slug}`;
  const o = obs.get(k) ?? { n: 0, trusted: 0, answered: 0, ms: [], cost: 0, notes: new Set() };
  o.n++;
  if (a.trusted) o.trusted++;
  if (a.value && Object.keys(a.value).length) o.answered++;
  if (typeof a.ms === "number") o.ms.push(a.ms);
  o.cost += a.cost_usd ?? 0;
  if (!a.trusted && a.note) o.notes.add(a.note.replace(/^paid Telegraph answer from .*? not trusted: /, ""));
  obs.set(k, o);
}

const intents = [...new Set([...(args.intents ?? []), ...asks.map((a) => a.intent)])].sort();
if (!intents.length) die("no intents: pass --ledger and/or --intents");

// ---- score ---------------------------------------------------------------
const report = { generated_at: new Date().toISOString(), node: args.offline ? "offline" : nodeUrl, epoch, rubric: "scoring/rubrics/miners.md", weights: W, measurable_max: MEASURABLE_MAX, intents: [] };

for (const intent of intents) {
  const ranking = board.intents?.[intent] ?? [];
  const slugs = new Set([...ranking.map((r) => r.miner_slug), ...[...obs.keys()].filter((k) => k.startsWith(intent + "|")).map((k) => k.split("|")[1])]);
  const rows = [...slugs].map((slug) => scoreMiner(intent, slug, ranking.find((r) => r.miner_slug === slug)));
  rows.sort((a, b) => b.measured - a.measured);
  const intentObs = rows.reduce((s, r) => ({ n: s.n + (r.observed?.n ?? 0), t: s.t + (r.observed?.trusted ?? 0) }), { n: 0, t: 0 });
  const serving = miners.filter((m) => m.supported_intents?.includes(intent)).length;
  report.intents.push({ intent, ranked: ranking.length > 0, ranked_miners: ranking.length, serving_miners: serving, top: ranking[0] ?? null, observed_paid: intentObs.n, observed_trusted: intentObs.t, verdict: verdict(ranking, intentObs, serving), miners: rows });
}

function scoreMiner(intent, slug, lb) {
  const m = bySlug.get(slug);
  const o = obs.get(`${intent}|${slug}`);
  const net = lb?.score ?? null;
  const passRate = o && o.n ? o.trusted / o.n : null;

  // quality: the network's independent score, blended with the app's own checks once there are enough of them
  // (an unranked intent has no network score, so the app's checks are the only quality evidence, at any n)
  let qFrac = net ?? passRate ?? 0;
  if (net !== null && passRate !== null && o.n >= OBSERVED_MIN_N) qFrac = (1 - OBSERVED_WEIGHT) * net + OBSERVED_WEIGHT * passRate;
  const quality = W.quality * qFrac;

  // reliability: registered active, scored this epoch, answered when the app paid
  const active = m?.activation_status === "active";
  const scoredNow = m?.last_scored_epoch === epoch && !!lb;
  const answeredRate = o && o.n ? o.answered / o.n : null;
  const reliability = (W.reliability / 3) * ((active ? 1 : 0) + (scoredNow ? 1 : 0) + (answeredRate ?? 0.5));

  // coverage / enablement: breadth across ranked intents, plus holding a routed (top-3) slot on this one
  const breadth = Math.min(1, (rankedOn.get(slug) ?? 0) / COVERAGE_FULL_INTENTS);
  const routed = lb && lb.rank <= 3 ? 1 : 0;
  const coverage = (W.coverage / 2) * (breadth + routed);

  // verified mission-app consumption: usable paid answers this app actually consumed
  const consumption = W.consumption * Math.min(1, (o?.trusted ?? 0) / USABLE_FOR_FULL_CONSUMPTION);

  // cost / latency
  const price = m?.min_price_usdc ?? null;
  const priceFrac = price === null ? 0.5 : Math.min(1, PRICE_TARGET_USDC / Math.max(price, 1));
  const med = o?.ms.length ? median(o.ms) : null;
  const latFrac = med === null ? 0.5 : clamp01((LAT_BAD_MS - med) / (LAT_BAD_MS - LAT_GOOD_MS));
  const costLatency = (W.costLatency / 2) * (priceFrac + latFrac);

  const parts = { quality, reliability, coverage, consumption, costLatency };
  const measured = Object.values(parts).reduce((a, b) => a + b, 0);
  const flags = [];
  if (quality < QUALITY_MIN) flags.push(`quality ${quality.toFixed(1)} < ${QUALITY_MIN} minimum`);
  if (!m) flags.push("not in the active miner registry");
  else if (!active) flags.push(`status ${m.activation_status}`);
  if (m && !lb) flags.push(net === null && passRate !== null ? `not ranked on this intent: quality from ${o.n} app check(s) only` : "not ranked on this intent");
  else if (m && !scoredNow) flags.push(`not scored this epoch (last ${m.last_scored_epoch ?? "never"})`);
  if (o && o.n >= OBSERVED_MIN_N && o.trusted === 0) flags.push(`0/${o.n} paid answers usable`);
  if (net !== null && passRate !== null && o.n >= OBSERVED_MIN_N && net - passRate > 0.5) flags.push("network score far above what the app observed");
  if (m && m.supported_intents?.length > 40) flags.push(`generalist (${m.supported_intents.length} intents)`);

  return {
    slug, id: m?.id ?? null, name: m?.name ?? null, rank: lb?.rank ?? null, network_score: net,
    observed: o ? { n: o.n, trusted: o.trusted, answered: o.answered, median_ms: med, spent_usd: round(o.cost, 2), rejections: [...o.notes].slice(0, 3) } : null,
    parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, round(v, 1)])),
    measured: round(measured, 1), out_of_100: round((measured / MEASURABLE_MAX) * 100, 0), quality_min_met: quality >= QUALITY_MIN, flags,
  };
}

function verdict(ranking, o, serving) {
  if (!ranking.length && !serving && !o.n) return { action: "NO_SUPPLY", why: "no active miner lists this intent; asks cannot be served (check the name, or propose the intent)" };
  const top = ranking[0]?.score ?? null;
  const pass = o.n ? o.t / o.n : null;
  if (o.n >= OBSERVED_MIN_N && o.t === 0) return { action: "SKIP_PAID", why: `0 of ${o.n} paid answers passed the app's checks` };
  if (top !== null && top < SKIP_TOP_SCORE && pass !== null && pass < SKIP_PASS_RATE) return { action: "SKIP_PAID", why: `top network score ${top} and ${o.t}/${o.n} usable` };
  if (top === null) return { action: "PROBE", why: "intent is not ranked this epoch, so routing can pick any miner" + (pass !== null ? `; ${o.t}/${o.n} usable so far` : "") };
  if (top >= PAY_TOP_SCORE && (pass === null || pass >= PAY_PASS_RATE)) return { action: "PAY", why: `top network score ${top}` + (pass !== null ? `, ${o.t}/${o.n} usable` : ", not yet observed") };
  return { action: "PROBE", why: `top network score ${top}` + (pass !== null ? `, ${o.t}/${o.n} usable` : ", not yet observed") };
}

// ---- output --------------------------------------------------------------
const md = renderMd(report);
if (args.out) {
  mkdirSync(args.out, { recursive: true });
  writeFileSync(join(args.out, "miners.json"), JSON.stringify(report, null, 2) + "\n");
  writeFileSync(join(args.out, "miners.md"), md);
  console.error(`wrote ${join(args.out, "miners.json")} and miners.md`);
}
process.stdout.write(md);

function renderMd(r) {
  const L = [];
  L.push(`# Miner scorecard`, "", `Node ${r.node}, epoch ${r.epoch}, generated ${r.generated_at}. Rubric: \`${r.rubric}\`. Scores cover the measurable ${r.measurable_max} of 100 points (integration/docs 5 and growth 20 need a human judge); "/100" rescales them.`, "");
  L.push(`## Routing verdicts for the app`, "", `| Intent | Verdict | Why | Serving / ranked | Top miner (score) |`, `|---|---|---|---:|---|`);
  for (const i of r.intents) L.push(`| \`${i.intent}\` | **${i.verdict.action}** | ${i.verdict.why} | ${i.serving_miners} / ${i.ranked_miners} | ${i.top ? `${i.top.miner_slug} (${i.top.score})` : "unranked"} |`);
  L.push("", `## Miners the app used, or would be routed to (top 3)`, "");
  for (const i of r.intents) {
    const shown = i.miners.filter((m) => m.observed || (m.rank && m.rank <= 3));
    if (!shown.length) continue;
    L.push(`### ${i.intent}`, "", `| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |`, `|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|`);
    for (const m of shown) {
      const o = m.observed;
      L.push(`| ${m.slug} | ${m.rank ?? "-"} | ${m.network_score ?? "-"} | ${o ? `${o.trusted}/${o.n}` : "-"} | ${o?.median_ms ?? "-"} | ${m.parts.quality} | ${m.parts.reliability} | ${m.parts.coverage} | ${m.parts.consumption} | ${m.parts.costLatency} | ${m.measured} | ${m.out_of_100} | ${m.flags.join("; ")} |`);
    }
    const rej = i.miners.flatMap((m) => m.observed?.rejections ?? []);
    if (rej.length) L.push("", `Why the app rejected answers: ${[...new Set(rej)].slice(0, 3).map((x) => "`" + x + "`").join(", ")}`);
    L.push("");
  }
  return L.join("\n") + "\n";
}

// ---- helpers -------------------------------------------------------------
function parseArgs(a) {
  const o = {};
  for (let i = 0; i < a.length; i++) {
    const k = a[i];
    if (k === "--ledger") (o.ledger ??= []).push(a[++i]);
    else if (k === "--intents") o.intents = a[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (k === "--node") o.node = a[++i];
    else if (k === "--out") o.out = a[++i];
    else if (k === "--offline") o.offline = [a[++i], a[++i]];
    else if (k === "-h" || k === "--help") { console.log(readFileSync(new URL(import.meta.url)).toString().split("\n").slice(1, 20).join("\n")); process.exit(0); }
    else die(`unknown argument ${k}`);
  }
  return o;
}
async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) die(`${url}: HTTP ${res.status}`);
  return res.json();
}
function readJson(f) { return JSON.parse(readFileSync(f, "utf8")); }
function median(xs) { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); }
function clamp01(x) { return Math.max(0, Math.min(1, x)); }
function round(x, d) { const f = 10 ** d; return Math.round(x * f) / f; }
function die(msg) { console.error(`score-miners: ${msg}`); process.exit(2); }

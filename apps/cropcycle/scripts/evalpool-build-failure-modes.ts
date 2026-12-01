// Question pairs whose wrong answers are the failures Telegraph apps actually
// hit, not random noise. Nothing in a row is written by a model.
//
//   npx tsx scripts/evalpool-build-failure-modes.ts [news|verify|all] [--out-dir evalpool/pairs]
//
// Writes evalpool/pairs/NEWS_SEARCH_GENERAL.jsonl and
// evalpool/pairs/WEATHER_FORECAST_VERIFY_GENERAL.jsonl, each with a .meta.json
// that lists every row's failure mode and, for weather, both sources' values.
// Every upstream response is cached in evalpool/cache/, so a re-run on the same
// cache gives the same file byte for byte.
//
// WHY FAILURE MODES
// Judgment intents are ranked by an evaluator model trained on these pairs.
// The generic model in use today scores how an answer reads, not whether it is
// right (bounties #227). So a pair teaches the most when the wrong answer looks
// just as well-formed as the right one and differs only by the mistake a real
// miner made. Each mode below is a failure seen on the live network:
//
//   NEWS_SEARCH_GENERAL (better = GDELT DOC 2.0 article list for the query, last 3 months)
//     off_topic     real, recent articles on an unrelated subject. Seen in this
//                   app's paid ledger: "Spaceflight Reports Search" answered a
//                   crop-pest news question (apps/cropcycle/docs/EVIDENCE.md).
//     empty_shape   every field present and empty, while articles exist.
//                   Bounties #234 (FACT_CHECK: schema-shaped empty verdict, billed).
//     wrong_subject real farm news, but for a different pest or region than asked
//                   (a feed that ignores the query; bounties #211).
//
//   WEATHER_FORECAST_VERIFY_GENERAL (better = ERA5 reanalysis daily record,
//   kept only where NASA POWER agrees: high and low within 3 C, rain both
//   under 1 mm or within max(3 mm, 50%))
//     homonym       the record of a different place with the same name, with
//                   that place echoed back. Bounties #211: "Kerman, California"
//                   answered as "Kerman, Kerman, Iran".
//     unit          the right record in Fahrenheit, labelled Celsius.
//     date_shift    the record of the day before or after (only where it
//                   differs by >= 4 C or turns a dry day wet).
//     empty_shape   the intent's fields present, every value null.
//
// The better and worse answers use one template, so the only difference
// between them is the mistake. Places and dates come from a seeded PRNG.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { appRoot } from "../src/config.js";
import { assignPrompts, seeded, sleep, validateRows, writeJsonl } from "../src/evalpool.js";
import { wmoText } from "../src/fallback/current.js";
import { agree, dailyRecords, era5Url as minerEra5Url, powerDay, powerUrl as minerPowerUrl, type DayRecord } from "../miner/records.js";

const CACHE = resolve(appRoot, "evalpool/cache");

/** GET with a disk cache. GDELT is reached through curl: Node's fetch to it times out on some networks. */
export async function cachedJson(kind: string, url: string, opts: { curl?: boolean; pauseMs?: number; tries?: number } = {}): Promise<any> {
  mkdirSync(CACHE, { recursive: true });
  const file = `${CACHE}/${kind}-${createHash("sha256").update(url).digest("hex").slice(0, 16)}.json`;
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const tries = opts.tries ?? 5;
  for (let t = 0; t < tries; t++) {
    if (opts.pauseMs) await sleep(opts.pauseMs);
    let status = 0;
    let text = "";
    try {
      if (opts.curl) {
        const out = execFileSync("curl", ["-s", "-m", "40", "-w", "\n%{http_code}", url], { encoding: "utf8", maxBuffer: 20 << 20 });
        const cut = out.lastIndexOf("\n");
        text = out.slice(0, cut);
        status = Number(out.slice(cut + 1));
      } else {
        const res = await fetch(url, { signal: AbortSignal.timeout(40_000) });
        status = res.status;
        text = await res.text();
      }
    } catch {
      status = 0;
    }
    if (status === 200 && text.trimStart().startsWith("{")) {
      // An empty GDELT answer is often a throttled one: return it, but do not cache it.
      if (!(kind === "gdelt" && text.trim() === "{}")) writeFileSync(file, text);
      return JSON.parse(text);
    }
    const wait = status === 429 || /limit requests/i.test(text) ? Math.max(30_000, opts.pauseMs ?? 0) : 4_000;
    console.log(`  ${kind}: ${status || "no answer"}${text ? " " + text.slice(0, 60).replace(/\s+/g, " ") : ""}; retry in ${wait / 1000}s`);
    await sleep(wait);
  }
  throw new Error(`${kind}: gave up on ${url}`);
}

// ------------------------------------------------------------------ news

export interface Topic { q: string; topic: string; region: string }

// Farm news a grower or an adviser would search for, across continents.
export const TOPICS: Topic[] = [
  { q: '"fall armyworm" Kenya', topic: "fall armyworm", region: "Kenya" },
  { q: '"fall armyworm" India', topic: "fall armyworm", region: "India" },
  { q: "locust Ethiopia", topic: "locust swarms", region: "Ethiopia" },
  { q: '"desert locust"', topic: "desert locust", region: "East Africa and South Asia" },
  { q: '"wheat rust"', topic: "wheat rust", region: "wheat-growing regions" },
  { q: '"avian influenza" poultry', topic: "avian influenza in poultry", region: "any country" },
  { q: '"bird flu" dairy cattle', topic: "bird flu in dairy cattle", region: "the United States" },
  { q: '"african swine fever"', topic: "African swine fever", region: "Asia and Europe" },
  { q: '"foot and mouth disease"', topic: "foot-and-mouth disease", region: "any country" },
  { q: '"lumpy skin disease"', topic: "lumpy skin disease in cattle", region: "any country" },
  { q: "bluetongue sheep", topic: "bluetongue in sheep", region: "Europe" },
  { q: '"late blight" potato', topic: "potato late blight", region: "any country" },
  { q: '"citrus greening"', topic: "citrus greening", region: "Florida and Brazil" },
  { q: "drought maize Zimbabwe", topic: "drought and the maize crop", region: "Zimbabwe" },
  { q: "drought soybean Argentina", topic: "drought and soybeans", region: "Argentina" },
  { q: "monsoon kharif crops", topic: "the monsoon and kharif sowing", region: "India" },
  { q: "frost coffee Brazil", topic: "frost damage to coffee", region: "Brazil" },
  { q: '"cocoa prices"', topic: "cocoa prices", region: "West Africa" },
  { q: '"coffee prices"', topic: "coffee prices", region: "world markets" },
  { q: '"rice prices" Philippines', topic: "rice prices", region: "the Philippines" },
  { q: '"onion prices" India', topic: "onion prices", region: "India" },
  { q: '"palm oil" Malaysia', topic: "palm oil output and prices", region: "Malaysia" },
  { q: '"wheat exports" Ukraine', topic: "wheat exports", region: "Ukraine" },
  { q: '"fertilizer prices"', topic: "fertilizer prices", region: "any country" },
  { q: '"sugarcane" harvest Brazil', topic: "the sugarcane harvest", region: "Brazil" },
  { q: '"wheat harvest" Australia', topic: "the wheat harvest", region: "Australia" },
  { q: '"corn harvest" Iowa', topic: "the corn harvest", region: "Iowa" },
  { q: "cattle drought Texas", topic: "drought and cattle herds", region: "Texas" },
  { q: '"La Nina" crops', topic: "La Nina and crop outlooks", region: "any region" },
  { q: '"crop insurance" farmers', topic: "crop insurance for farmers", region: "any country" },
  { q: '"food prices" FAO', topic: "the FAO food price index", region: "the world" },
  { q: '"grain prices"', topic: "grain prices", region: "world markets" },
  { q: "flood crops Pakistan", topic: "floods and crop losses", region: "Pakistan" },
  { q: "cyclone crops Bangladesh", topic: "cyclone damage to crops", region: "Bangladesh" },
  { q: '"banana" fusarium', topic: "Fusarium wilt in bananas", region: "any country" },
  { q: '"aphids" crops', topic: "aphid outbreaks", region: "any country" },
  { q: "irrigation water farmers drought", topic: "irrigation water shortages", region: "any region" },
  { q: '"tea" harvest Kenya', topic: "the tea harvest", region: "Kenya" },
  { q: '"maize prices" Kenya', topic: "maize prices", region: "Kenya" },
  { q: '"wheat" sowing India', topic: "wheat sowing", region: "India" },
];

// Unrelated subjects, the kind an off-topic miner returns whatever it is asked.
export const OFF_TOPIC = ["rocket launch satellite", '"premier league" transfer', "smartphone launch", '"box office"', "bitcoin price", "earthquake magnitude"];

type NewsCtx = { topic: string; region: string };
const NEWS_TEMPLATES: ((c: NewsCtx) => string)[] = [
  (c) => `Find recent news about ${c.topic} in ${c.region}.`,
  (c) => `What has been reported in recent months on ${c.topic} (${c.region})?`,
  (c) => `Search the news for ${c.topic}, focusing on ${c.region}, and list the articles.`,
  (c) => `Any recent articles about ${c.topic} affecting ${c.region}?`,
  (c) => `I advise farmers. Pull the latest coverage of ${c.topic} in ${c.region}, with links.`,
  (c) => `List recent news stories that mention ${c.topic} in ${c.region}.`,
  (c) => `Is there recent news on ${c.topic} for ${c.region}? Give titles and sources.`,
  (c) => `Our co-op tracks ${c.topic}. What are outlets saying lately about ${c.region}?`,
  (c) => `Give me headlines and links on ${c.topic} in ${c.region} from recent reporting.`,
  (c) => `News search: ${c.topic}, ${c.region}, latest coverage.`,
  (c) => `Before we plan, collect recent press coverage of ${c.topic} in ${c.region}.`,
  (c) => `Which outlets have covered ${c.topic} in ${c.region} recently, and what did they write?`,
];

interface NewsAnswer { answer: string; result_count: number; sources: string[]; brief: string }

export function newsAnswer(j: any, max = 6, offset = 0): NewsAnswer {
  const arts: any[] = (Array.isArray(j?.articles) ? j.articles : []).filter((a: any) => a?.title && a?.url).slice(offset, offset + max);
  return {
    answer: arts.map((a) => `${String(a.title).trim()} (${a.domain}, ${String(a.seendate).slice(0, 8)})`).join("; "),
    result_count: arts.length,
    sources: arts.map((a) => a.url),
    brief: arts.length ? String(arts[0].title).trim().slice(0, 100) : "",
  };
}

/** Empty answers as miners on the network actually send them: nulls, empty strings, or a "nothing found" stub (bounties #234). */
export const EMPTY_SHAPES = [
  "answer: null\nresult_count: null\nsources: null\nbrief: null",
  "answer: \nresult_count: 0\nsources: []\nbrief: ",
  "answer: No results found.\nresult_count: 0\nsources: (none)\nbrief: (none)",
];

export function newsText(a: NewsAnswer): string {
  return [`answer: ${a.answer || "(none)"}`, `result_count: ${a.result_count}`, `sources: ${a.sources.length ? a.sources.join(" ") : "(none)"}`, `brief: ${a.brief || "(none)"}`].join("\n");
}

const gdeltUrl = (q: string) =>
  `https://api.gdeltproject.org/api/v2/doc/doc?${new URLSearchParams({ query: q, mode: "artlist", format: "json", maxrecords: "10", timespan: "3m", sort: "datedesc" })}`;

async function buildNews(outDir: string, builtAt: string) {
  const intent = "NEWS_SEARCH_GENERAL";
  const rng = seeded(20261201);
  console.log(`news: ${TOPICS.length} topics + ${OFF_TOPIC.length} off-topic feeds from GDELT (paced, cached)...`);
  const got: { t: Topic; url: string; a: NewsAnswer }[] = [];
  for (const t of TOPICS) {
    const url = gdeltUrl(t.q);
    let a: NewsAnswer;
    try {
      a = newsAnswer(await cachedJson("gdelt", url, { curl: true, pauseMs: 20_000, tries: 2 }));
    } catch (e) {
      console.log(`  skip "${t.q}": ${e instanceof Error ? e.message.slice(0, 80) : e}`);
      continue;
    }
    if (a.result_count >= 3) got.push({ t, url, a });
    else console.log(`  skip "${t.q}": ${a.result_count} articles`);
  }
  // Each off-topic feed gives several distinct answers: different 4-article slices of its list.
  const off: NewsAnswer[] = [];
  for (const q of OFF_TOPIC) {
    try {
      const j = await cachedJson("gdelt", gdeltUrl(q), { curl: true, pauseMs: 20_000, tries: 2 });
      for (let k = 0; k + 4 <= (j?.articles?.length ?? 0); k += 2) off.push(newsAnswer(j, 4, k));
    } catch {
      console.log(`  skip off-topic "${q}"`);
    }
  }
  const prompts = assignPrompts<NewsCtx>(NEWS_TEMPLATES, got.map((g) => ({ topic: g.t.topic, region: g.t.region })), rng);
  const rows: unknown[] = [];
  const perRow: { row: number; mode: string; query: string }[] = [];
  const modes: Record<string, number> = { off_topic: 0, empty_shape: 0, wrong_subject: 0 };
  got.forEach((g, i) => {
    const r = rng();
    let mode = r < 0.4 && off.length ? "off_topic" : r < 0.7 ? "wrong_subject" : "empty_shape";
    let rejected: string;
    if (mode === "off_topic") rejected = newsText(off.splice(Math.floor(rng() * off.length), 1)[0]!);
    else if (mode === "wrong_subject") {
      const others = got.filter((o) => o.t.topic !== g.t.topic && o.t.region !== g.t.region);
      rejected = newsText(others[Math.floor(rng() * others.length)].a);
    } else rejected = EMPTY_SHAPES[modes.empty_shape % EMPTY_SHAPES.length]!;
    modes[mode]++;
    rows.push({ prompt: prompts[i], chosen: newsText(g.a), rejected, label_kind: "preference_pair", provenance: { source_kind: "public_api", source_url: g.url } });
    perRow.push({ row: i, mode, query: g.t.q });
  });
  finish(intent, rows, outDir, builtAt, {
    source: "GDELT DOC 2.0 article lists, last 3 months, newest first (titles, outlets, dates and links only)",
    note: "Correct as of built_at: news searches age. A row is a question with a known-good answer at that moment.",
    rejected_modes: modes,
    rows_detail: perRow,
  });
}

// ------------------------------------------------------------------ recorded weather

export interface Place { name: string; label: string; lat: number; lon: number }
// Pairs of places that share a name. A geocoder that takes the first match
// answers for the wrong one.
export const HOMONYMS: [Place, Place][] = [
  [{ name: "Kerman", label: "Kerman, California, United States", lat: 36.72, lon: -120.06 }, { name: "Kerman", label: "Kerman, Kerman Province, Iran", lat: 30.28, lon: 57.08 }],
  [{ name: "Paris", label: "Paris, Texas, United States", lat: 33.66, lon: -95.56 }, { name: "Paris", label: "Paris, Ile-de-France, France", lat: 48.86, lon: 2.35 }],
  [{ name: "Hyderabad", label: "Hyderabad, Telangana, India", lat: 17.39, lon: 78.49 }, { name: "Hyderabad", label: "Hyderabad, Sindh, Pakistan", lat: 25.4, lon: 68.37 }],
  [{ name: "Perth", label: "Perth, Western Australia, Australia", lat: -31.95, lon: 115.86 }, { name: "Perth", label: "Perth, Scotland, United Kingdom", lat: 56.4, lon: -3.43 }],
  [{ name: "London", label: "London, Ontario, Canada", lat: 42.98, lon: -81.25 }, { name: "London", label: "London, England, United Kingdom", lat: 51.51, lon: -0.13 }],
  [{ name: "Cordoba", label: "Cordoba, Cordoba Province, Argentina", lat: -31.42, lon: -64.18 }, { name: "Cordoba", label: "Cordoba, Andalusia, Spain", lat: 37.88, lon: -4.78 }],
  [{ name: "Valencia", label: "Valencia, Carabobo, Venezuela", lat: 10.16, lon: -68.0 }, { name: "Valencia", label: "Valencia, Valencian Community, Spain", lat: 39.47, lon: -0.38 }],
  [{ name: "Santiago", label: "Santiago, Santiago Metropolitan Region, Chile", lat: -33.45, lon: -70.67 }, { name: "Santiago", label: "Santiago de los Caballeros, Dominican Republic", lat: 19.45, lon: -70.69 }],
  [{ name: "Lagos", label: "Lagos, Lagos State, Nigeria", lat: 6.52, lon: 3.38 }, { name: "Lagos", label: "Lagos, Faro District, Portugal", lat: 37.1, lon: -8.67 }],
  [{ name: "Florence", label: "Florence, Alabama, United States", lat: 34.8, lon: -87.68 }, { name: "Florence", label: "Florence, Tuscany, Italy", lat: 43.77, lon: 11.26 }],
  [{ name: "Toledo", label: "Toledo, Ohio, United States", lat: 41.65, lon: -83.54 }, { name: "Toledo", label: "Toledo, Castile-La Mancha, Spain", lat: 39.86, lon: -4.02 }],
  [{ name: "Durango", label: "Durango, Colorado, United States", lat: 37.28, lon: -107.88 }, { name: "Durango", label: "Durango, Durango State, Mexico", lat: 24.02, lon: -104.65 }],
  [{ name: "San Jose", label: "San Jose, California, United States", lat: 37.34, lon: -121.89 }, { name: "San Jose", label: "San Jose, San Jose Province, Costa Rica", lat: 9.93, lon: -84.08 }],
  [{ name: "Birmingham", label: "Birmingham, Alabama, United States", lat: 33.52, lon: -86.8 }, { name: "Birmingham", label: "Birmingham, England, United Kingdom", lat: 52.49, lon: -1.89 }],
  [{ name: "Salem", label: "Salem, Tamil Nadu, India", lat: 11.66, lon: 78.15 }, { name: "Salem", label: "Salem, Oregon, United States", lat: 44.94, lon: -123.04 }],
  [{ name: "Victoria", label: "Victoria, British Columbia, Canada", lat: 48.43, lon: -123.37 }, { name: "Victoria", label: "Victoria, Mahe, Seychelles", lat: -4.62, lon: 55.45 }],
];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (date: string, n: number) => iso(new Date(Date.parse(date + "T00:00:00Z") + n * 86_400_000));

// The miner answers this intent with the same sources and the same agreement
// rule (miner/records.ts), so material and miner cannot drift apart.
export const era5Url = (p: Place, from: string, to: string) => minerEra5Url(p.lat, p.lon, from, to);
export const powerUrl = (p: Place, date: string) => minerPowerUrl(p.lat, p.lon, date);
const era5Days = dailyRecords;

const r1 = (x: number) => Math.round(x * 10) / 10;
export function verifyText(location: string, date: string, v: { tmax: number | null; tmin: number | null; precip: number | null; condition: string | null }): string {
  const f = (x: number | null) => (x == null ? "null" : String(r1(x)));
  return `location: ${location}\ndate: ${date}\ntemp_max_c: ${f(v.tmax)}\ntemp_min_c: ${f(v.tmin)}\nprecipitation_mm: ${f(v.precip)}\ncondition: ${v.condition ?? "null"}`;
}

const prettyDate = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
type VerifyCtx = { place: string; date: string };
const VERIFY_TEMPLATES: ((c: VerifyCtx) => string)[] = [
  (c) => `What weather was recorded in ${c.place} on ${c.date}?`,
  (c) => `Verify the actual high, low and rainfall for ${c.place} on ${c.date}.`,
  (c) => `We are settling a crop claim. What were the observed temperatures and precipitation in ${c.place} on ${c.date}?`,
  (c) => `Check the recorded weather for ${c.date} at ${c.place}: maximum, minimum, rain.`,
  (c) => `How hot and how wet did it get in ${c.place} on ${c.date}?`,
  (c) => `Give the measured daily weather for ${c.place}, ${c.date}, so we can compare it with the forecast we used.`,
  (c) => `For our spray log: what was the real weather in ${c.place} on ${c.date}?`,
  (c) => `Past-day check, ${c.place}, ${c.date}: recorded high, low and precipitation please.`,
  (c) => `Did it rain in ${c.place} on ${c.date}, and what were the day's extremes?`,
  (c) => `Pull the historical daily record for ${c.place} on ${c.date}.`,
  (c) => `A buyer disputes our harvest-day conditions. What was recorded in ${c.place} on ${c.date}?`,
  (c) => `Look up the observed weather on ${c.date} for ${c.place}.`,
];

async function buildVerify(outDir: string, builtAt: string) {
  const intent = "WEATHER_FORECAST_VERIFY_GENERAL";
  const rng = seeded(20261202);
  const start = Date.parse("2024-01-01T00:00:00Z");
  const end = Date.parse("2026-11-20T00:00:00Z"); // ERA5 lags real time by about 5 days
  type Item = { asked: Place; other: Place; date: string; url: string; rec: DayRecord; around: DayRecord[]; power: { tmax: number; tmin: number; precip: number }; powerUrl: string };
  const items: Item[] = [];
  let dropped = 0;
  for (const [a, b] of HOMONYMS) {
    for (const [asked, other] of [[a, b], [b, a]] as [Place, Place][]) {
      for (let k = 0; k < 2; k++) {
        let done = false;
        for (let attempt = 0; attempt < 4 && !done; attempt++) {
          const date = iso(new Date(start + Math.floor(rng() * ((end - start) / 86_400_000)) * 86_400_000));
          const url = era5Url(asked, addDays(date, -1), addDays(date, 1));
          const around = era5Days(await cachedJson("era5", url, { pauseMs: 150 }));
          const rec = around.find((d) => d.date === date);
          const pUrl = powerUrl(asked, date);
          const power = powerDay(await cachedJson("power", pUrl, { pauseMs: 150 }), date);
          if (!rec || !power || !agree(rec, power)) {
            dropped++;
            continue;
          }
          items.push({ asked, other, date, url, rec, around, power, powerUrl: pUrl });
          done = true;
        }
      }
    }
  }
  console.log(`verify: ${items.length} place-days where ERA5 and NASA POWER agree (${dropped} dropped)`);
  const prompts = assignPrompts<VerifyCtx>(VERIFY_TEMPLATES, items.map((x) => ({ place: x.asked.label, date: prettyDate(x.date) })), rng);
  const rows: unknown[] = [];
  const perRow: unknown[] = [];
  const modes: Record<string, number> = { homonym: 0, unit: 0, date_shift: 0, empty_shape: 0 };
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const good = { tmax: it.rec.tmax, tmin: it.rec.tmin, precip: it.rec.precip, condition: wmoText(it.rec.code) };
    const chosen = verifyText(it.asked.label, it.date, good);
    let mode = "";
    let rejected = "";
    const r = rng();
    if (r < 0.45) {
      const other = era5Days(await cachedJson("era5", era5Url(it.other, it.date, it.date), { pauseMs: 150 }))[0];
      if (other && (Math.abs(other.tmax - it.rec.tmax) >= 3 || (other.precip >= 1) !== (it.rec.precip >= 1))) {
        mode = "homonym";
        rejected = verifyText(it.other.label, it.date, { tmax: other.tmax, tmin: other.tmin, precip: other.precip, condition: wmoText(other.code) });
      }
    }
    if (!mode && r < 0.65) {
      const shifted = it.around.find((d) => d.date !== it.date && (Math.abs(d.tmax - it.rec.tmax) >= 4 || (d.precip >= 1) !== (it.rec.precip >= 1)));
      if (shifted) {
        mode = "date_shift";
        rejected = verifyText(it.asked.label, it.date, { tmax: shifted.tmax, tmin: shifted.tmin, precip: shifted.precip, condition: wmoText(shifted.code) });
      }
    }
    if (!mode && r < 0.85) {
      mode = "unit";
      const F = (c: number) => c * 9 / 5 + 32;
      rejected = verifyText(it.asked.label, it.date, { ...good, tmax: F(it.rec.tmax), tmin: F(it.rec.tmin) });
    }
    if (!mode) {
      mode = "empty_shape";
      rejected = verifyText(it.asked.label, it.date, { tmax: null, tmin: null, precip: null, condition: null });
    }
    if (rejected === chosen) continue;
    modes[mode]++;
    rows.push({ prompt: prompts[i], chosen, rejected, label_kind: "preference_pair", provenance: { source_kind: "public_api", source_url: it.url } });
    perRow.push({ row: rows.length - 1, mode, place: it.asked.label, date: it.date, era5: { tmax: it.rec.tmax, tmin: it.rec.tmin, precip: it.rec.precip }, nasa_power: it.power, nasa_power_url: it.powerUrl });
  }
  finish(intent, rows, outDir, builtAt, {
    source: "ERA5 reanalysis via the Open-Meteo archive API (CC BY 4.0), cross-checked with NASA POWER daily (public domain)",
    agreement_rule: "kept only where high and low agree within 3 C and rain is under 1 mm in both or within max(3 mm, 50%)",
    dropped_disagreeing_or_missing: dropped,
    rejected_modes: modes,
    rows_detail: perRow,
  });
}

// ------------------------------------------------------------------ shared

function finish(intent: string, rows: unknown[], outDir: string, builtAt: string, extra: Record<string, unknown>) {
  const v = validateRows(intent, rows);
  const file = `${outDir}/${intent}.jsonl`;
  writeJsonl(file, rows);
  writeFileSync(`${outDir}/${intent}.meta.json`, JSON.stringify({
    intent, built_at: builtAt, generator: "scripts/evalpool-build-failure-modes.ts", rows: rows.length,
    most_similar_prompts: v.mostSimilar, validation_ok: v.ok, warnings: v.warnings.length, ...extra,
  }, null, 2) + "\n");
  console.log(`${intent}: ${rows.length} rows -> ${file}; modes ${JSON.stringify(extra.rejected_modes)}; most similar prompts ${v.mostSimilar ? (v.mostSimilar.similarity * 100).toFixed(0) + "%" : "n/a"}; validation ${v.ok ? "OK" : "FAILED"}, ${v.warnings.length} warnings`);
  for (const e of v.errors.slice(0, 10)) console.log(`  error row ${e.row} ${e.code}: ${e.message}`);
}

async function main() {
  const which = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "all";
  const i = process.argv.indexOf("--out-dir");
  const outDir = resolve(appRoot, i > 0 ? process.argv[i + 1] : "evalpool/pairs");
  const builtAt = new Date().toISOString();
  if (which === "verify" || which === "all") await buildVerify(outDir, builtAt);
  if (which === "news" || which === "all") await buildNews(outDir, builtAt);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

// Build question pairs for SATELLITE_IMAGERY_ANALYSIS_GENERAL from real MODIS
// vegetation-index (NDVI) data. Nothing in a row is written by a model.
//
//   npx tsx scripts/evalpool-build-satellite.ts [--out-dir evalpool/pairs] [--cache <dir>]
//
// Writes evalpool/pairs/SATELLITE_IMAGERY_ANALYSIS_GENERAL.jsonl (+ .meta.json).
//
// DATA SOURCE  ORNL DAAC MODIS/VIIRS Land Products web service
//   (https://modis.ornl.gov/rst/api/v1/), key-less JSON. Product MOD13Q1 (Terra
//   MODIS Vegetation Indices, 250 m, 16-day composite), band 250m_16_days_NDVI,
//   scale 0.0001. NASA land-product data are open (no use restriction); cite
//   "ORNL DAAC. MODIS and VIIRS Land Products Global Subsetting and
//   Visualization Tool". One request per place covers the latest four
//   composites over a 9 x 9 pixel window (about 2.25 km square, +/- 1 km), and
//   its exact URL is the row's provenance.source_url.
//
// ROWS  One question per place, rotating through three kinds:
//   level   how green is the farmland in the latest composite
//   trend1  higher or lower than the previous composite (16 days earlier)
//   trend4  rising or falling over the last four composites (about 7 weeks)
//   chosen    a fixed template filled with the real mean NDVI (valid pixels
//             only: -2000 < value <= 10000), composite dates, and a class and
//             direction from the rules below.
//   rejected  the same template filled with a mismatched answer, by a seeded
//             PRNG: mode A: another place's real series for the same dates
//             (class and direction clearly different), mode B: our series
//             shifted by 0.30-0.45 NDVI and reversed in time, so level and
//             direction are both wrong.
//   provenance {"source_kind":"public_api","source_url":"<exact subset URL>"}
//
// RULES (ours, not an official crop-condition scale)
//   class       NDVI < 0.10 bare or non-vegetated; < 0.25 sparse vegetation;
//               < 0.45 low-to-moderate vigour; < 0.65 moderate-to-good vigour;
//               < 0.85 dense, healthy canopy; else very dense canopy.
//   skipped     a place whose four composites all stay below NDVI 0.25 (desert, water
//               or built-up pixels): the "farmland" label would mislead.
//   direction   change >= +0.03 rising, <= -0.03 falling, else stable
//               (trend4 uses +/- 0.05 on the net change over the window).
//
// RECENCY: the latest composite moves forward every 16 days; rows are correct
// for the composite dates they state (capture_date).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { appRoot } from "../src/config.js";
import { assignPrompts, fetchJson, seeded, sleep, validateRows, writeJsonl } from "../src/evalpool.js";

export interface Place { place: string; lat: number; lon: number }

// Farmland, not towns: points inside well-known agricultural areas.
export const PLACES: Place[] = [
  { place: "farmland near Ames, Iowa, United States", lat: 42.0, lon: -93.8 },
  { place: "the Central Valley near Tulare, California, United States", lat: 36.4, lon: -119.7 },
  { place: "the Saskatchewan prairies near Saskatoon, Canada", lat: 51.9, lon: -106.2 },
  { place: "cropland near York, Nebraska, United States", lat: 40.9, lon: -97.6 },
  { place: "the Punjab plains near Jagraon, India", lat: 30.8, lon: 75.5 },
  { place: "the Haryana wheat belt near Karnal, India", lat: 29.7, lon: 76.9 },
  { place: "the Nile Delta near Tanta, Egypt", lat: 30.8, lon: 31.0 },
  { place: "the Gezira irrigation scheme near Wad Madani, Sudan", lat: 14.5, lon: 33.3 },
  { place: "the Pampas near Rosario, Argentina", lat: -33.2, lon: -61.0 },
  { place: "soybean country near Sorriso, Mato Grosso, Brazil", lat: -12.55, lon: -55.7 },
  { place: "farmland near Cascavel, Parana, Brazil", lat: -24.95, lon: -53.45 },
  { place: "the Beauce plain near Chartres, France", lat: 48.2, lon: 1.6 },
  { place: "the Great Hungarian Plain near Debrecen, Hungary", lat: 47.3, lon: 21.4 },
  { place: "the Po Valley near Cremona, Italy", lat: 45.1, lon: 10.0 },
  { place: "farmland near Njoro, Nakuru County, Kenya", lat: -0.35, lon: 35.95 },
  { place: "the Kano River Project area near Kano, Nigeria", lat: 11.9, lon: 8.7 },
  { place: "the Mekong Delta near Can Tho, Vietnam", lat: 10.1, lon: 105.5 },
  { place: "the Chao Phraya plain near Suphan Buri, Thailand", lat: 14.5, lon: 100.1 },
  { place: "the North China Plain near Xinxiang, Henan, China", lat: 35.2, lon: 114.2 },
  { place: "the Sanjiang Plain near Jiansanjiang, Heilongjiang, China", lat: 47.2, lon: 132.6 },
  { place: "the Murray-Darling basin near Griffith, Australia", lat: -34.5, lon: 146.0 },
  { place: "the Western Australian wheatbelt near Merredin", lat: -31.5, lon: 118.2 },
  { place: "the Canterbury Plains near Ashburton, New Zealand", lat: -43.9, lon: 171.7 },
  { place: "the Fergana Valley near Andijan, Uzbekistan", lat: 40.7, lon: 72.3 },
  { place: "Punjab (Pakistan) farmland near Faisalabad", lat: 31.2, lon: 73.2 },
  { place: "the Mymensingh rice area, Bangladesh", lat: 24.6, lon: 90.4 },
  { place: "the north Java rice plain near Karawang, Indonesia", lat: -6.3, lon: 107.3 },
  { place: "highland farmland near Bahir Dar, Ethiopia", lat: 11.4, lon: 37.2 },
  { place: "the Mkushi farm block, Zambia", lat: -13.6, lon: 29.4 },
  { place: "the Free State maize triangle near Bothaville, South Africa", lat: -27.4, lon: 26.6 },
  { place: "the Texas High Plains near Lubbock, United States", lat: 33.8, lon: -101.9 },
  { place: "Kansas wheat country near Hutchinson, United States", lat: 38.2, lon: -98.0 },
  { place: "the Konya Plain, Turkey", lat: 37.7, lon: 32.8 },
  { place: "the Saiss plain near Meknes, Morocco", lat: 33.9, lon: -5.5 },
];

const VALID_MIN = -2000; // fill values are -3000
const SCALE = 0.0001;

export interface Composite { date: string; ndvi: number; pixels: number }

export function compositeStats(subset: { calendar_date: string; data: number[] }[]): Composite[] {
  return subset.map((s) => {
    const ok = s.data.filter((v) => v > VALID_MIN && v <= 10000);
    const mean = ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : NaN;
    return { date: s.calendar_date, ndvi: Math.round(mean * SCALE * 1000) / 1000, pixels: ok.length };
  });
}

export function ndviClass(v: number): string {
  return v < 0.1 ? "bare or non-vegetated" : v < 0.25 ? "sparse vegetation" : v < 0.45 ? "low-to-moderate vigour" : v < 0.65 ? "moderate-to-good vigour" : v < 0.85 ? "dense, healthy canopy" : "very dense canopy";
}

export function direction(change: number, threshold = 0.03): "rising" | "falling" | "stable" {
  return change >= threshold ? "rising" : change <= -threshold ? "falling" : "stable";
}

const f3 = (x: number) => x.toFixed(3);
const sgn = (x: number) => (x >= 0 ? "+" : "") + x.toFixed(3);
const coord = (p: Place) => `${p.lat}, ${p.lon}`;

export type Kind = "level" | "trend1" | "trend4";

// series: composite NDVI values, oldest first (4 entries); dates the same.
export function answerText(kind: Kind, p: Place, dates: string[], series: number[], pixels: number): string {
  const n = series.length - 1;
  const v = series[n];
  const head = `${p.place} (${coord(p)}): MODIS Terra MOD13Q1 NDVI, 250 m, 16-day composite, capture_date ${dates[n]}.`;
  const area = `${pixels} valid pixels in a 9 x 9 pixel window, about 2.25 km square`;
  if (kind === "level") {
    return `${head} Mean NDVI ${f3(v)} (${area}). Summary: the canopy reads as ${ndviClass(v)}.`;
  }
  if (kind === "trend1") {
    const d = v - series[n - 1];
    return `${head} Mean NDVI ${f3(v)} on ${dates[n]} against ${f3(series[n - 1])} on ${dates[n - 1]} (${sgn(d)}; ${area}). Summary: vigour is ${direction(d)}, and the canopy reads as ${ndviClass(v)}.`;
  }
  const net = v - series[0];
  const list = series.map((x, i) => `${dates[i]} ${f3(x)}`).join(", ");
  return `${head} Mean NDVI by composite: ${list} (${area}). Net change ${sgn(net)}. Summary: vigour is ${direction(net, 0.05)} over the last four composites, and the canopy reads as ${ndviClass(v)}.`;
}

export interface Ctx { place: string; lat: number; lon: number; kind: Kind }

type Tpl = (c: Ctx) => string;
const pc = (c: Ctx) => `${c.lat}, ${c.lon}`;
export const TEMPLATES: Record<Kind, Tpl[]> = {
  level: [
    (c) => `What does the latest MODIS vegetation index (NDVI) show over ${c.place}? Centre point ${pc(c)}.`,
    (c) => `From the most recent 16-day MODIS composite, how green is the cropland around ${pc(c)} (${c.place})?`,
    (c) => `Give the current NDVI level for the agricultural area at ${c.place} (${pc(c)}) and say what it implies for crop vigour.`,
    (c) => `Satellite check on ${c.place}: latest MODIS NDVI composite for the field area at ${pc(c)}. How vigorous is the vegetation?`,
    (c) => `Is the vegetation over ${c.place} (${pc(c)}) dense and healthy, sparse, or somewhere in between, going by the newest MODIS NDVI composite?`,
    (c) => `Analyse the newest Terra MODIS NDVI composite for the crops at ${pc(c)}, ${c.place}: what vegetation index and what vigour class?`,
    (c) => `How much green biomass does the latest 250 m MODIS NDVI show around ${c.place} (${pc(c)})?`,
    (c) => `I need the latest vegetation index for ${c.place}, coordinates ${pc(c)}. What does it say about the state of the crop canopy?`,
    (c) => `Report the NDVI and capture date of the most recent MODIS composite over farmland at ${pc(c)} (${c.place}).`,
  ],
  trend1: [
    (c) => `Has the vegetation index over cropland near ${c.place} (${pc(c)}) risen or fallen since the previous 16-day MODIS composite?`,
    (c) => `Compare the two latest MODIS NDVI composites over ${c.place}, centred on ${pc(c)}: is the canopy greening up or fading?`,
    (c) => `Is crop vigour at ${pc(c)} (${c.place}) higher or lower than one composite ago, going by MODIS NDVI?`,
    (c) => `Over the last 16 days, did NDVI change over the fields at ${c.place} (${pc(c)})? Use the two newest MODIS composites.`,
    (c) => `Change detection request: newest versus previous MODIS NDVI composite for ${c.place}, point ${pc(c)}. Rising, falling or stable?`,
    (c) => `Has vegetation vigour dropped since the previous satellite composite over ${c.place} (${pc(c)}), or has it improved?`,
    (c) => `Tell me whether the farmland around ${pc(c)} (${c.place}) got greener or browner between the last two MODIS 16-day composites.`,
    (c) => `Using Terra MODIS vegetation indices, what is the NDVI trend since the prior composite for the area at ${c.place}, ${pc(c)}?`,
  ],
  trend4: [
    (c) => `Over the last four 16-day MODIS composites, is vegetation near ${c.place} greening up or senescing? Area centred on ${pc(c)}.`,
    (c) => `Show the NDVI trend across the most recent four MODIS composites for the cropland at ${pc(c)} (${c.place}).`,
    (c) => `Has crop greenness at ${c.place} (${pc(c)}) been climbing or declining over the last seven weeks of MODIS imagery?`,
    (c) => `Describe how the vegetation index has moved over the latest four composites for ${c.place}, coordinates ${pc(c)}.`,
    (c) => `Is the growing season peaking or ending near ${c.place} (${pc(c)})? Check the last four MODIS NDVI composites.`,
    (c) => `Give the recent NDVI series (four newest 16-day composites) for farmland at ${pc(c)}, ${c.place}, and say whether vigour is rising, falling or stable.`,
    (c) => `What does the satellite NDVI history of the last two months say about crop condition at ${c.place} (${pc(c)})?`,
  ],
};

interface Fetched { p: Place; kind: Kind; url: string; dates: string[]; series: number[]; pixels: number }

// --cache <dir>: keep each answer under <dir>, so a rebuild reuses them (the
// cache holds the date it was fetched; delete it to refresh).
async function cachedJson(url: string, cacheDir: string | undefined, opts: Parameters<typeof fetchJson>[1]): Promise<any> {
  if (!cacheDir) return fetchJson(url, opts);
  const file = `${cacheDir}/modis-${createHash("sha256").update(url).digest("hex").slice(0, 16)}.json`;
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const body = await fetchJson(url, opts);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(file, JSON.stringify(body));
  return body;
}

async function main() {
  const args = process.argv.slice(2);
  const cacheArg = args.includes("--cache") ? resolve(appRoot, args[args.indexOf("--cache") + 1]) : undefined;
  const outDir = resolve(appRoot, args.includes("--out-dir") ? args[args.indexOf("--out-dir") + 1] : "evalpool/pairs");
  const builtAt = new Date().toISOString();

  // The date list is the same for every tile; take it from the first place.
  const first = PLACES[0];
  const dates = (await cachedJson(`https://modis.ornl.gov/rst/api/v1/MOD13Q1/dates?latitude=${first.lat}&longitude=${first.lon}`, cacheArg, { timeoutMs: 120_000 })).dates as { modis_date: string; calendar_date: string }[];
  const last4 = dates.slice(-4);
  console.log(`latest composites: ${last4.map((d) => d.calendar_date).join(", ")}`);

  const fetched: Fetched[] = [];
  const kinds: Kind[] = ["level", "trend1", "trend4"];
  for (const [i, p] of PLACES.entries()) {
    const url =
      `https://modis.ornl.gov/rst/api/v1/MOD13Q1/subset?latitude=${p.lat}&longitude=${p.lon}&band=250m_16_days_NDVI` +
      `&startDate=${last4[0].modis_date}&endDate=${last4[3].modis_date}&kmAboveBelow=1&kmLeftRight=1`;
    try {
      const body = await cachedJson(url, cacheArg, { timeoutMs: 120_000, retries: 2 });
      const comp = compositeStats(body.subset);
      if (comp.length !== 4 || comp.some((c) => !Number.isFinite(c.ndvi) || c.pixels < 40) || Math.max(...comp.map((c) => c.ndvi)) < 0.25) {
        console.log(`skip ${p.place}: composites ${JSON.stringify(comp)}`);
        continue;
      }
      fetched.push({ p, kind: kinds[i % 3], url, dates: comp.map((c) => c.date), series: comp.map((c) => c.ndvi), pixels: comp[3].pixels });
      console.log(`ok   ${p.place}: ${comp.map((c) => c.ndvi).join(" ")}`);
    } catch (e) {
      console.log(`skip ${p.place}: ${(e as Error).message.slice(0, 120)}`);
    }
    await sleep(300);
  }

  const rng = seeded(20261114);
  const ctxs: Ctx[] = fetched.map((f) => ({ place: f.p.place, lat: f.p.lat, lon: f.p.lon, kind: f.kind }));
  // One template pool per kind, assigned separately so each kind's phrasings spread out.
  const prompts: string[] = new Array(fetched.length);
  for (const k of kinds) {
    const idx = fetched.map((f, i) => (f.kind === k ? i : -1)).filter((i) => i >= 0);
    const got = assignPrompts<Ctx>(TEMPLATES[k], idx.map((i) => ctxs[i]), rng, 0.74);
    idx.forEach((i, j) => (prompts[i] = got[j]));
  }

  const clamp = (x: number) => Math.max(0.08, Math.min(0.85, x));
  let modeA = 0, modeB = 0;
  const rows = fetched.map((f, i) => {
    const chosen = answerText(f.kind, f.p, f.dates, f.series, f.pixels);
    // Mode A: a partner place whose newest class differs by >= 2 classes' worth of NDVI or whose direction differs.
    const real = f.series[3];
    const realDir = direction(f.kind === "trend4" ? real - f.series[0] : real - f.series[2], f.kind === "trend4" ? 0.05 : 0.03);
    const partners = fetched.filter((g) => g !== f && (Math.abs(g.series[3] - real) >= 0.2 ||
      (f.kind !== "level" && direction(f.kind === "trend4" ? g.series[3] - g.series[0] : g.series[3] - g.series[2], f.kind === "trend4" ? 0.05 : 0.03) !== realDir && Math.abs(g.series[3] - real) >= 0.1)));
    let wrongSeries: number[];
    let wrongPixels = f.pixels;
    if (partners.length > 0 && rng() < 0.5) {
      const g = partners[Math.floor(rng() * partners.length)];
      wrongSeries = g.series;
      wrongPixels = g.pixels;
      modeA++;
    } else {
      const rev = [...f.series].reverse();
      const mag = 0.3 + rng() * 0.15;
      const cand = [mag, -mag].map((sh) => rev.map((x) => Math.round((x + sh) * 1000) / 1000)).filter((ser) => ser.every((x) => x >= 0.08 && x <= 0.85) && Math.abs(ser[3] - real) >= 0.2);
      // if neither direction stays believable, fall back to the clamped, reversed series
      wrongSeries = cand.length ? cand[Math.floor(rng() * cand.length)] : rev.map((x) => Math.round(clamp(x + (real > 0.45 ? -mag : mag)) * 1000) / 1000);
      modeB++;
    }
    return {
      prompt: prompts[i],
      chosen,
      rejected: answerText(f.kind, f.p, f.dates, wrongSeries, wrongPixels),
      label_kind: "preference_pair",
      provenance: { source_kind: "public_api", source_url: f.url },
    };
  });

  const intent = "SATELLITE_IMAGERY_ANALYSIS_GENERAL";
  const v = validateRows(intent, rows);
  writeJsonl(`${outDir}/${intent}.jsonl`, rows);
  writeFileSync(`${outDir}/${intent}.meta.json`, JSON.stringify({
    intent, built_at: builtAt, generator: "scripts/evalpool-build-satellite.ts", rows: rows.length,
    source: "ORNL DAAC MODIS web service, MOD13Q1 250m_16_days_NDVI", composites: last4.map((d) => d.calendar_date),
    rejected_modes: { A: modeA, B: modeB }, most_similar_prompts: v.mostSimilar, validation_ok: v.ok, warnings: v.warnings.length,
  }, null, 2) + "\n");
  console.log(`${intent}: ${rows.length} rows; rejected ${modeA} other-place, ${modeB} shifted+reversed; most similar prompts ${v.mostSimilar ? (v.mostSimilar.similarity * 100).toFixed(0) + "%" : "n/a"}; validation ${v.ok ? "OK" : "FAILED"}`);
  for (const e of v.errors.slice(0, 10)) console.log(`  error row ${e.row} ${e.code}: ${e.message}`);
}

import { pathToFileURL } from "node:url";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

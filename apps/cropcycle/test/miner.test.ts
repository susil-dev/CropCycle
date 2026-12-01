import { test } from "node:test";
import assert from "node:assert/strict";
import { gdeltQuery, MinerError, news, resolvePlace, windowDays } from "../miner/core.js";

test("gdeltQuery: the plan stage's OR list keeps each topic and the country, drops month and year", () => {
  assert.equal(
    gdeltQuery("locust swarm OR armyworm OR crop pest outbreak OR crop disease outbreak Kenya November 2026"),
    '("locust swarm" OR armyworm OR "crop pest" OR "crop disease") Kenya',
  );
});

test("gdeltQuery: the monitor stage's sentence becomes pests OR'd plus the country", () => {
  assert.equal(gdeltQuery("Recent news of fall armyworm or aphids outbreaks on maize in Kenya"), '("fall armyworm" OR aphids) Kenya');
});

test("gdeltQuery: a query already in GDELT syntax is left alone", () => {
  assert.equal(gdeltQuery('("fall armyworm" OR aphids) Kenya'), '("fall armyworm" OR aphids) Kenya');
});

test("gdeltQuery: a single topic with no boolean", () => {
  assert.equal(gdeltQuery("armyworm Kenya"), "armyworm Kenya");
  assert.equal(gdeltQuery("What is the latest news on the Federal Reserve?"), "Federal Reserve");
});

test("gdeltQuery: empty or stopword-only queries are a 400", () => {
  assert.throws(() => gdeltQuery("   "), (e: unknown) => e instanceof MinerError && e.status === 400);
  assert.throws(() => gdeltQuery("the latest news"), (e: unknown) => e instanceof MinerError && e.status === 400);
});

test("windowDays: 24 h is one day, 240 h ten, capped at 16, junk is one", () => {
  assert.equal(windowDays(undefined), 1);
  assert.equal(windowDays("24"), 1);
  assert.equal(windowDays(25), 2);
  assert.equal(windowDays(240), 10);
  assert.equal(windowDays(1000), 16);
  assert.equal(windowDays("abc"), 1);
  assert.equal(windowDays(-5), 1);
});

const geo = (results: unknown[]) => (async () => new Response(JSON.stringify({ results }))) as unknown as typeof fetch;

test("resolvePlace: coordinates need no lookup and are range-checked", async () => {
  assert.deepEqual(await resolvePlace("-0.28,36.07", geo([])), { lat: -0.28, lon: 36.07, label: "-0.28,36.07" });
  await assert.rejects(resolvePlace("95,10", geo([])), (e: unknown) => e instanceof MinerError && e.status === 400);
});

test("resolvePlace: the country after the comma picks among same-named places", async () => {
  const f = geo([
    { name: "Nakuru", admin1: "Somewhere", country: "Elsewhere", country_code: "XX", latitude: 1, longitude: 2 },
    { name: "Nakuru", admin1: "Nakuru", country: "Kenya", country_code: "KE", latitude: -0.28, longitude: 36.07 },
  ]);
  assert.deepEqual(await resolvePlace("Nakuru, Kenya", f), { lat: -0.28, lon: 36.07, label: "Nakuru, Kenya" });
});

test("resolvePlace: an unknown place is a 404, not a guess", async () => {
  await assert.rejects(resolvePlace("Nowhereville", geo([])), (e: unknown) => e instanceof MinerError && e.status === 404);
});

test("news: GDELT's rate-limit text is retried once, then mapped to the intent's fields", async () => {
  let calls = 0;
  const f = (async () => {
    calls++;
    if (calls === 1) return new Response("Please limit requests to one every 5 seconds");
    return new Response(JSON.stringify({ articles: [{ title: "Armyworm spreads in Rift Valley", domain: "example.com", seendate: "20261128", url: "https://example.com/a" }] }));
  }) as unknown as typeof fetch;
  const out = await news("armyworm Kenya", f);
  assert.equal(calls, 2);
  assert.equal(out.result_count, 1);
  assert.deepEqual(out.sources, ["https://example.com/a"]);
  assert.equal(out.summary, "Armyworm spreads in Rift Valley");
});

test("news: a GDELT query error is a 422 so the caller is not charged", async () => {
  const f = (async () => new Response("Queries containing OR'd terms must be surrounded by ().")) as unknown as typeof fetch;
  await assert.rejects(news("armyworm Kenya", f), (e: unknown) => e instanceof MinerError && e.status === 422);
});

// ---------------------------------------------------------------- place guard, farm notes, records

import { farmNotes, placeNote } from "../miner/core.js";
import { agree, median, nearestMetar, parseDay, temperature, verify } from "../miner/records.js";

/** A fake fetch that answers by URL substring, in order of the routes given. */
const routes = (table: [string, unknown][]) =>
  (async (input: RequestInfo | URL) => {
    const url = String(input);
    const hit = table.find(([k]) => url.includes(k));
    if (!hit) return new Response("not found", { status: 404 });
    return hit[1] instanceof Response ? hit[1] : new Response(JSON.stringify(hit[1]));
  }) as unknown as typeof fetch;

const KERMANS = [
  { name: "Kerman", admin1: "Kerman", country: "Iran", country_code: "IR", latitude: 30.28, longitude: 57.08 },
  { name: "Kerman", admin1: "California", country: "United States", country_code: "US", latitude: 36.72, longitude: -120.06 },
];

test("resolvePlace + placeNote: a bare ambiguous name says which place it picked and names the others (bounties #211)", async () => {
  const p = await resolvePlace("Kerman", geo(KERMANS));
  assert.equal(p.label, "Kerman, Iran");
  assert.deepEqual(p.alternatives, ["Kerman, California, United States"]);
  const note = placeNote("Kerman", p);
  assert.match(note, /Kerman, Iran \(30\.28, 57\.08\)/);
  assert.match(note, /also names Kerman, California, United States/);
});

test("resolvePlace: a qualified name is not ambiguous, and its note has no alternatives", async () => {
  const p = await resolvePlace("Kerman, California", geo(KERMANS));
  assert.equal(p.label, "Kerman, California, United States");
  assert.equal(p.alternatives, undefined);
  assert.equal(placeNote("Kerman, California", p), "Place: Kerman, California, United States (36.72, -120.06).");
});

const day = (date: string, o: Partial<Record<string, number>>) => ({ date, temp_max_c: 20, temp_min_c: 8, precip_mm: 0, precip_prob_pct: 10, wind_max_kmh: 10, gust_max_kmh: 15, weather_code: 1, ...o });

test("farmNotes: frost, heat, and the first calm dry day to spray", () => {
  const notes = farmNotes([day("2026-12-01", { gust_max_kmh: 40 }), day("2026-12-02", { temp_min_c: -1, precip_mm: 4 }), day("2026-12-03", { temp_max_c: 36 })]);
  assert.deepEqual(notes, ["frost risk on 2026-12-02", "heat stress (35 C or more) on 2026-12-03", "first calm, dry day for spraying: 2026-12-03 (gusts under 25 km/h, under 1 mm rain)"]);
  assert.deepEqual(farmNotes([day("2026-12-01", { gust_max_kmh: 30 }), day("2026-12-02", { precip_mm: 5 })]), ["no calm, dry day for spraying in this window"]);
  assert.deepEqual(farmNotes([day("2026-12-01", {})]), [], "one day is not a window to plan a spray in");
});

test("median and nearestMetar: odd and even counts; the airport must be within 50 km and 3 hours", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  const now = Date.parse("2026-12-01T12:00:00Z");
  const list = [
    { icaoId: "FAR", lat: 52.5, lon: 0, temp: 5, obsTime: now / 1000 - 600 },
    { icaoId: "OLD", lat: 51.5, lon: 0, temp: 9, obsTime: now / 1000 - 4 * 3600 },
    { icaoId: "EGLC", lat: 51.505, lon: 0.055, temp: 12, obsTime: now / 1000 - 1200 },
  ];
  const r = nearestMetar(list, 51.51, -0.13, now)!;
  assert.match(r.source, /^METAR EGLC \(13 km away\)$/);
  assert.equal(r.value, 12);
  assert.equal(nearestMetar(list.slice(0, 2), 51.51, -0.13, now), null);
});

test("temperature: the answer is the median of the readings that came back, and one failing source is not an error", async () => {
  const f = routes([
    ["geocoding-api", { results: [{ name: "London", admin1: "England", country: "United Kingdom", latitude: 51.51, longitude: -0.13 }] }],
    ["models=ecmwf_ifs025", { current: { time: "2026-12-01T12:00", temperature_2m: 10.4 } }],
    ["current=temperature_2m", { current: { time: "2026-12-01T12:00", temperature_2m: 11.4 } }],
    ["aviationweather.gov", new Response("down", { status: 503 })],
  ]);
  const out = await temperature("London, United Kingdom", f);
  assert.equal(out.temperature_c, 10.9);
  assert.equal(out.temp_c, 10.9);
  assert.match(String(out.summary), /median of 2 readings/);
});

test("agree: within 3 C and matching rain agree; a dry day against a wet one does not", () => {
  assert.equal(agree({ tmax: 30, tmin: 15, precip: 0 }, { tmax: 32.5, tmin: 13, precip: 0.6 }), true);
  assert.equal(agree({ tmax: 30, tmin: 15, precip: 0 }, { tmax: 33.5, tmin: 15, precip: 0 }), false);
  assert.equal(agree({ tmax: 20, tmin: 10, precip: 0.2 }, { tmax: 20, tmin: 10, precip: 9 }), false);
  assert.equal(agree({ tmax: 20, tmin: 10, precip: 20 }, { tmax: 20, tmin: 10, precip: 28 }), true);
});

test("parseDay: ISO days, timestamps and written dates; junk is a 400", () => {
  assert.equal(parseDay("2025-06-14"), "2025-06-14");
  assert.equal(parseDay("2025-06-14T22:00:00Z"), "2025-06-14");
  assert.equal(parseDay("14 June 2025"), "2025-06-14");
  assert.throws(() => parseDay("last tuesday-ish"), (e: unknown) => e instanceof MinerError && e.status === 400);
});

test("verify: today and future days are refused (a forecast is not a record); a past day is ERA5 with NASA POWER's check", async () => {
  const now = new Date("2026-12-01T10:00:00Z");
  await assert.rejects(verify("-0.3,36.07", "2026-12-01", geo([]), now), (e: unknown) => e instanceof MinerError && e.status === 400);
  await assert.rejects(verify("-0.3,36.07", "2027-01-01", geo([]), now), (e: unknown) => e instanceof MinerError && e.status === 400);
  const f = routes([
    ["archive-api.open-meteo.com", { daily: { time: ["2025-06-14"], temperature_2m_max: [35.8], temperature_2m_min: [18], precipitation_sum: [0], weather_code: [2] } }],
    ["power.larc.nasa.gov", { properties: { parameter: { T2M_MAX: { "20250614": 35.9 }, T2M_MIN: { "20250614": 18.1 }, PRECTOTCORR: { "20250614": 0 } } } }],
  ]);
  const out = await verify("36.72,-120.06", "2025-06-14", f, now);
  assert.deepEqual(
    { date: out.date, temp_max_c: out.temp_max_c, temp_min_c: out.temp_min_c, precipitation_mm: out.precipitation_mm, condition: out.condition },
    { date: "2025-06-14", temp_max_c: 35.8, temp_min_c: 18, precipitation_mm: 0, condition: "partly cloudy" },
  );
  assert.match(String(out.summary), /ERA5 reanalysis.*NASA POWER agrees/);
});
